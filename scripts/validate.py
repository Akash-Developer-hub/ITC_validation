import json
import os
import re
import shutil
import sqlite3
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor


CHUNK_SIZE = 1024 * 1024
VALIDATED_DIR = "D:\\VM\\ITC\\scripts\\validated"


def regexp(pattern, value):
	if value is None:
		return False
	return re.search(pattern, str(value)) is not None


def open_sqlite_connection(destination_path):
	connection = sqlite3.connect(destination_path, check_same_thread=False)
	connection.create_function("REGEXP", 2, regexp)
	return connection


def quote_identifier(name):
	return '"' + str(name).replace('"', '""') + '"'


def table_exists(cursor, table_name):
	cursor.execute(
		"SELECT 1 FROM sqlite_master WHERE type = ? AND name = ? LIMIT 1",
		("table", table_name),
	)
	return cursor.fetchone() is not None


def column_exists(cursor, table_name, column_name):
	if not table_exists(cursor, table_name):
		return False, "Table not found"

	cursor.execute(f"PRAGMA table_info({quote_identifier(table_name)})")
	while True:
		row = cursor.fetchone()
		if row is None:
			break
		if len(row) > 1 and row[1] == column_name:
			return True, None

	return False, "Column not found"


def map_sqlite_error(error):
	message = str(error).lower()
	if "no such table" in message:
		return "Table not found"
	if "no such column" in message or "has no column named" in message:
		return "Column not found"
	return str(error)


def extract_member(zip_file, member_info, destination_path):
	with zip_file.open(member_info) as source, open(destination_path, "wb") as destination:
		while True:
			chunk = source.read(CHUNK_SIZE)
			if not chunk:
				break
			destination.write(chunk)


def get_rule_value(rule, key, default=None):
	if isinstance(rule, dict):
		return rule.get(key, default)
	return default


def build_rule_result(rule_type, table_name, column_name, passed, error):
	return {
		"type": rule_type,
		"table": table_name,
		"column": column_name,
		"passed": passed,
		"error": error,
	}


def normalize_sqlite_name(name):
	base = os.path.basename(str(name)).lower()
	if base.endswith(".sqlite"):
		base = base[:-7]

	for suffix in ("-old", "_old", "-bak", "_bak", "-backup", "_backup", "-latest", "_latest"):
		if base.endswith(suffix):
			base = base[:-len(suffix)]

	if base.endswith("s") and len(base) > 1:
		base = base[:-1]

	return base


def normalize_identifier(name):
	value = str(name).lower()
	value = re.sub(r"[^a-z0-9]", "", value)
	if value.endswith("s") and len(value) > 1:
		value = value[:-1]
	return value


def list_sqlite_rule_keys(rules_config):
	keys = []
	for key, value in rules_config.items():
		if not isinstance(key, str):
			continue
		if key == "*" or key.startswith("__"):
			continue
		if key.lower().endswith(".sqlite") and isinstance(value, list):
			keys.append(key)
	return keys


def expected_tables_from_rules(rules):
	tables = set()
	if not isinstance(rules, list):
		return tables
	for rule in rules:
		if not isinstance(rule, dict):
			continue
		table_name = rule.get("table")
		if isinstance(table_name, str) and table_name:
			tables.add(table_name)
	return tables


def resolve_rule_key_by_name(filename, rules_config):
	if filename in rules_config and isinstance(rules_config.get(filename), list):
		return filename

	normalized_target = normalize_sqlite_name(filename)
	for key in list_sqlite_rule_keys(rules_config):
		normalized_key = normalize_sqlite_name(key)
		if normalized_key == normalized_target:
			return key
		if normalized_key.startswith(normalized_target) or normalized_target.startswith(normalized_key):
			return key

	return None


def fetch_table_names(cursor):
	cursor.execute("SELECT name FROM sqlite_master WHERE type = ?", ("table",))
	tables = set()
	while True:
		row = cursor.fetchone()
		if row is None:
			break
		if len(row) > 0 and isinstance(row[0], str):
			tables.add(row[0])
	return tables


def resolve_actual_table_name(cursor, expected_table_name, actual_tables=None):
	if actual_tables is None:
		if table_exists(cursor, expected_table_name):
			return expected_table_name
		actual_tables = fetch_table_names(cursor)
	elif expected_table_name in actual_tables:
		return expected_table_name

	normalized_expected = normalize_identifier(expected_table_name)

	for table_name in actual_tables:
		normalized_actual = normalize_identifier(table_name)
		if normalized_actual == normalized_expected:
			return table_name
		if normalized_actual.startswith(normalized_expected) or normalized_expected.startswith(normalized_actual):
			return table_name

	return None


def resolve_rule_key_by_tables(cursor, rules_config, actual_tables=None):
	if actual_tables is None:
		actual_tables = fetch_table_names(cursor)
	best_key = None
	best_score = 0

	for key in list_sqlite_rule_keys(rules_config):
		rules = rules_config.get(key)
		expected_tables = expected_tables_from_rules(rules)
		if not expected_tables:
			continue

		score = len(expected_tables.intersection(actual_tables))
		if score > best_score:
			best_score = score
			best_key = key

	return best_key


def run_rule(cursor, rule, actual_tables=None):
	rule_type = get_rule_value(rule, "type")
	table_name = get_rule_value(rule, "table")
	column_name = get_rule_value(rule, "column")

	if rule_type == "table_exists":
		try:
			passed = resolve_actual_table_name(cursor, table_name, actual_tables) is not None
			return build_rule_result(rule_type, table_name, None, passed, None if passed else "Table not found")
		except Exception as exc:
			return build_rule_result(rule_type, table_name, None, False, str(exc))

	try:
		resolved_table_name = resolve_actual_table_name(cursor, table_name, actual_tables)

		if rule_type == "column_exists":
			if resolved_table_name is None:
				return build_rule_result(rule_type, table_name, column_name, False, "Table not found")
			passed, error = column_exists(cursor, resolved_table_name, column_name)
			return build_rule_result(rule_type, table_name, column_name, passed, error)

		if resolved_table_name is None:
			return build_rule_result(rule_type, table_name, column_name, False, "Table not found")

		quoted_table = quote_identifier(resolved_table_name)
		quoted_column = quote_identifier(column_name)

		if rule_type == "no_nulls":
			cursor.execute(
				f"SELECT COUNT(*) FROM {quoted_table} WHERE {quoted_column} IS NULL"
			)
			row = cursor.fetchone()
			count = row[0] if row is not None else 0
			passed = count == 0
			return build_rule_result(rule_type, table_name, column_name, passed, None if passed else f"Found {count} null values")

		if rule_type == "is_blob":
			cursor.execute(
				f"SELECT COUNT(*) FROM {quoted_table} WHERE typeof({quoted_column}) != 'blob' AND {quoted_column} IS NOT NULL"
			)
			row = cursor.fetchone()
			count = row[0] if row is not None else 0
			passed = count == 0
			return build_rule_result(rule_type, table_name, column_name, passed, None if passed else f"Found {count} non-blob values")

		if rule_type == "is_multipolygon":
			cursor.execute(
				f"SELECT COUNT(*) FROM {quoted_table} WHERE {quoted_column} IS NOT NULL AND UPPER(CAST({quoted_column} AS TEXT)) NOT LIKE 'MULTIPOLYGON%'"
			)
			row = cursor.fetchone()
			count = row[0] if row is not None else 0
			passed = count == 0
			return build_rule_result(rule_type, table_name, column_name, passed, None if passed else f"Found {count} non-multipolygon values")

		if rule_type == "value_range":
			min_value = get_rule_value(rule, "min")
			max_value = get_rule_value(rule, "max")
			cursor.execute(
				f"SELECT COUNT(*) FROM {quoted_table} WHERE {quoted_column} IS NOT NULL AND ({quoted_column} < ? OR {quoted_column} > ?)",
				(min_value, max_value),
			)
			row = cursor.fetchone()
			count = row[0] if row is not None else 0
			passed = count == 0
			return build_rule_result(rule_type, table_name, column_name, passed, None if passed else f"Found {count} out-of-range values")

		if rule_type == "pattern":
			regex_pattern = get_rule_value(rule, "regex", "")
			re.compile(regex_pattern)
			cursor.execute(
				f"SELECT COUNT(*) FROM {quoted_table} WHERE {quoted_column} IS NOT NULL AND NOT ({quoted_column} REGEXP ?)",
				(regex_pattern,),
			)
			row = cursor.fetchone()
			failed_count = row[0] if row is not None else 0

			passed = failed_count == 0
			return build_rule_result(
				rule_type,
				table_name,
				column_name,
				passed,
				None if passed else f"{failed_count} rows do not match pattern",
			)

		return build_rule_result(rule_type, table_name, column_name, False, f"Unknown rule type: {rule_type}")
	except sqlite3.Error as exc:
		return build_rule_result(rule_type, table_name, column_name, False, map_sqlite_error(exc))
	except Exception as exc:
		return build_rule_result(rule_type, table_name, column_name, False, str(exc))


def process_sqlite_member_from_zip(args):
	zip_path, member_name, extraction_dir, rules_config = args
	with zipfile.ZipFile(zip_path) as zip_file:
		member_info = zip_file.getinfo(member_name)
		return process_sqlite_member(zip_file, member_info, extraction_dir, rules_config)


def process_sqlite_member(zip_file, member_info, extraction_dir, rules_config):
	filename = os.path.basename(member_info.filename)
	temp_filename = member_info.filename.replace("/", "__").replace("\\", "__")
	destination_path = os.path.join(extraction_dir, temp_filename)
	file_result = {
		"file": filename,
		"status": "skipped",
		"rules": [],
	}
	matched_rule_key = None

	connection = None
	try:
		extract_member(zip_file, member_info, destination_path)
		connection = open_sqlite_connection(destination_path)
		cursor = connection.cursor()
		actual_tables = fetch_table_names(cursor)

		matched_rule_key = resolve_rule_key_by_name(filename, rules_config)
		if matched_rule_key is not None:
			rules = rules_config.get(matched_rule_key)
		else:
			rules = None

		if rules is None:
			table_matched_key = resolve_rule_key_by_tables(cursor, rules_config, actual_tables)
			if table_matched_key is not None:
				matched_rule_key = table_matched_key
				rules = rules_config.get(table_matched_key)

		if rules is None:
			rules = rules_config.get("*")
			if rules is not None:
				matched_rule_key = "*"

		if rules is None:
			return file_result, matched_rule_key

		if not isinstance(rules, list):
			file_result["status"] = "failed"
			file_result["error"] = "Invalid rules format"
			return file_result, matched_rule_key

		all_passed = True
		for rule in rules:
			rule_result = run_rule(cursor, rule, actual_tables)
			file_result["rules"].append(rule_result)
			if not rule_result["passed"]:
				all_passed = False

		file_result["status"] = "passed" if all_passed else "failed"
		return file_result, matched_rule_key
	except Exception as exc:
		file_result["status"] = "failed"
		file_result["error"] = str(exc)
		return file_result, matched_rule_key
	finally:
		if connection is not None:
			try:
				connection.close()
			except Exception:
				pass

		if os.path.exists(destination_path):
			try:
				os.remove(destination_path)
			except Exception as exc:
				if file_result.get("status") != "failed":
					file_result["status"] = "failed"
				file_result["error"] = str(exc)


def get_required_zip_files(rules_config):
	required_files = rules_config.get("__zip_contains__", [])
	if isinstance(required_files, list):
		result = []
		for item in required_files:
			if isinstance(item, str) and item.lower().endswith(".sqlite"):
				result.append(os.path.basename(item))
		return result

	result = []
	for key, value in rules_config.items():
		if not isinstance(key, str):
			continue
		if key == "*" or key.startswith("__"):
			continue
		if key.lower().endswith(".sqlite") and isinstance(value, list):
			result.append(os.path.basename(key))
	return result


def build_missing_zip_file_result(filename):
	return {
		"file": filename,
		"status": "failed",
		"rules": [],
		"error": "Missing required file in ZIP",
	}


def write_output_file(output_path, zip_path, results):
	overall_passed = all(file_result.get("status") != "failed" for file_result in results)
	output = {
		"zip": os.path.basename(zip_path),
		"overall_passed": overall_passed,
		"files": results,
	}
	with open(output_path, "w", encoding="utf-8") as f:
		json.dump(output, f, indent=2)

	return output


def unique_destination_path(destination_dir, filename):
	base_name, extension = os.path.splitext(filename)
	candidate = os.path.join(destination_dir, filename)
	if not os.path.exists(candidate):
		return candidate

	index = 1
	while True:
		candidate = os.path.join(destination_dir, f"{base_name}_{index}{extension}")
		if not os.path.exists(candidate):
			return candidate
		index += 1


def move_zip_to_validated(zip_path, validated_dir):
	os.makedirs(validated_dir, exist_ok=True)
	destination_path = unique_destination_path(validated_dir, os.path.basename(zip_path))
	shutil.move(zip_path, destination_path)
	return destination_path


def parse_cli_args(argv):
	move_requested = "--move" in argv
	filtered_argv = [token for token in argv if token != "--move"]

	if len(filtered_argv) < 2:
		return None, None, None, None, move_requested

	zip_path = None
	extraction_dir = None
	rules_path = None
	output_path = None

	# Positional mode: receive_zip.py <zip> <dir> <rules> <output>
	if len(filtered_argv) >= 5 and not filtered_argv[1].startswith("--") and not filtered_argv[2].startswith("--") and not filtered_argv[3].startswith("--") and not filtered_argv[4].startswith("--"):
		return filtered_argv[1], filtered_argv[2], filtered_argv[3], filtered_argv[4], move_requested

	# Hybrid mode supported for current usage:
	# receive_zip.py <zip> --zip <dir> --dir <rules> --rules <output> --output
	if len(filtered_argv) >= 2 and not filtered_argv[1].startswith("--"):
		zip_path = filtered_argv[1]

	i = 2
	while i < len(filtered_argv):
		token = filtered_argv[i]
		if token in ("--zip", "--dir", "--rules", "--output"):
			next_value = filtered_argv[i + 1] if i + 1 < len(filtered_argv) and not filtered_argv[i + 1].startswith("--") else None

			# Standard named flags mode
			if token == "--zip" and next_value is not None:
				if zip_path is None:
					zip_path = next_value
				elif extraction_dir is None:
					extraction_dir = next_value
				i += 2
				continue

			if token == "--dir" and next_value is not None:
				if extraction_dir is None:
					extraction_dir = next_value
				elif rules_path is None:
					rules_path = next_value
				i += 2
				continue

			if token == "--rules" and next_value is not None:
				if rules_path is None:
					rules_path = next_value
				elif output_path is None:
					output_path = next_value
				i += 2
				continue

			if token == "--output" and next_value is not None:
				output_path = next_value
				i += 2
				continue

			i += 1
			continue

		i += 1

	# If --output had no value, but --rules carried output path in hybrid mode,
	# keep the value already set in output_path.
	if zip_path and extraction_dir and rules_path and output_path:
		return zip_path, extraction_dir, rules_path, output_path, move_requested

	return None, None, None, None, move_requested


def main():
	zip_path, extraction_dir, rules_path, output_path, move_requested = parse_cli_args(sys.argv)

	if not zip_path or not extraction_dir or not rules_path or not output_path:
		print(json.dumps({"error": "Missing arguments", "overall_passed": False}))
		return

	try:
		with open(rules_path, "r", encoding="utf-8") as rules_file:
			rules_config = json.load(rules_file)
	except Exception:
		print(json.dumps({"error": "Invalid rules JSON", "overall_passed": False}))
		return

	results = []
	covered_required_keys = set()

	try:
		os.makedirs(extraction_dir, exist_ok=True)
		with zipfile.ZipFile(zip_path) as zip_file:
			required_files = get_required_zip_files(rules_config)
			sqlite_members = [
				member_info.filename
				for member_info in zip_file.infolist()
				if not member_info.is_dir() and os.path.basename(member_info.filename).lower().endswith(".sqlite")
			]

			if len(sqlite_members) > 1:
				worker_count = min(len(sqlite_members), os.cpu_count() or 1)
				with ProcessPoolExecutor(max_workers=worker_count) as executor:
					for file_result, matched_rule_key in executor.map(
						process_sqlite_member_from_zip,
						[(zip_path, member_name, extraction_dir, rules_config) for member_name in sqlite_members],
					):
						results.append(file_result)
						if matched_rule_key is not None and matched_rule_key != "*":
							covered_required_keys.add(os.path.basename(matched_rule_key))
						covered_required_keys.add(file_result["file"])
			else:
				for member_name in sqlite_members:
					file_result, matched_rule_key = process_sqlite_member_from_zip((zip_path, member_name, extraction_dir, rules_config))
					results.append(file_result)
					if matched_rule_key is not None and matched_rule_key != "*":
						covered_required_keys.add(os.path.basename(matched_rule_key))
					covered_required_keys.add(file_result["file"])

			for required_file in required_files:
				if required_file not in covered_required_keys:
					results.append(build_missing_zip_file_result(required_file))
	except zipfile.BadZipFile:
		print(json.dumps({"error": "Invalid ZIP", "overall_passed": False}))
		return
	except Exception as exc:
		print(json.dumps({"error": str(exc), "overall_passed": False}))
		return

	output = write_output_file(output_path, zip_path, results)

	if move_requested or output.get("overall_passed"):
		try:
			moved_path = move_zip_to_validated(zip_path, VALIDATED_DIR)
			if move_requested:
				print("--move supplied. ZIP moved to:", moved_path)
			else:
				print("Validation passed. ZIP moved to:", moved_path)
		except Exception as exc:
			print(json.dumps({"error": f"Failed to move ZIP: {str(exc)}", "overall_passed": output.get("overall_passed", False)}))
			return

	print("Processing completed. Results written to:", output_path)


if __name__ == "__main__":
	main()
