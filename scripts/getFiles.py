#!/usr/bin/env python3
"""Receive uploaded zip or sqlite files and store them in a predefined location."""

from __future__ import annotations

import argparse
import io
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from email import policy
from email.parser import BytesParser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import zipfile


DEFAULT_STORAGE_DIR = Path("D:\\VM\\ITC\\scripts\\sqliteZips")
# Allow OSM/PBF as well so uploads are stored in the correct folder
ALLOWED_EXTENSIONS = {".zip", ".sqlite", ".sqlite3", ".db", ".pbf", ".osm"}
DEFAULT_N8N_WEBHOOK_URL = "http://192.168.0.5:5678/webhook/precheck"
logger = logging.getLogger("precheck.upload")

# Directory for raw OSM/PBF files
DEFAULT_OSM_DIR = Path("D:\\VM\\ITC\\scripts\\osmFiles")


def log_event(event: str, **fields) -> None:
	message = {"event": event, **fields}
	logger.info(json.dumps(message, ensure_ascii=True))


def trigger_validation_pipeline(
	webhook_url: str,
	zip_file_path: str,
	api_key: str | None,
	output_filename: str,
	rules_filename: str,
	include_move_flag: bool = False,
) -> dict:
	zip_filename = Path(zip_file_path).name
	payload = {
		"output": output_filename,
		"zipFile": zip_filename,
		"rules": rules_filename,
	}
	if include_move_flag:
		payload["move"] = "--move"
	body = json.dumps(payload).encode("utf-8")
	headers = {
		"Content-Type": "application/json",
	}

	if api_key:
		headers["Authorization"] = f"Bearer {api_key}"

	request = urllib.request.Request(
		webhook_url,
		data=body,
		headers=headers,
		method="POST",
	)

	try:
		with urllib.request.urlopen(request, timeout=15) as response:
			status_code = getattr(response, "status", 200)
			response_body = response.read().decode("utf-8", errors="replace")
			return {
				"status": "triggered",
				"http_status": status_code,
				"zipFile": zip_filename,
				"response": response_body,
			}
	except urllib.error.HTTPError as exc:
		response_body = exc.read().decode("utf-8", errors="replace") if hasattr(exc, "read") else str(exc)
		return {
			"status": "failed",
			"http_status": exc.code,
			"zipFile": zip_filename,
			"error": response_body,
		}
	except Exception as exc:
		return {
			"status": "failed",
			"zipFile": zip_filename,
			"error": str(exc),
		}


def ensure_storage_dir(storage_dir: Path) -> Path:
	storage_dir.mkdir(parents=True, exist_ok=True)
	return storage_dir


def normalize_filename(filename: str) -> str:
	name = Path(filename).name.strip()
	name = re.sub(r"[^A-Za-z0-9._-]+", "_", name)
	return name or "upload.bin"


def has_allowed_extension(filename: str) -> bool:
	return Path(filename).suffix.lower() in ALLOWED_EXTENSIONS


def detect_file_type(path: Path) -> str:
	if zipfile.is_zipfile(path):
		return "zip"

	# Recognize OSM/PBF by extension as PBF/protobuf header is not trivial here
	if path.suffix.lower() in ('.pbf', '.osm'):
		return 'osm'

	try:
		with path.open("rb") as handle:
			header = handle.read(16)
		if header.startswith(b"SQLite format 3\x00"):
			return "sqlite"
	except OSError:
		return "unknown"

	if path.suffix.lower() == ".sqlite":
		return "sqlite"

	return "unknown"


def unique_destination(storage_dir: Path, filename: str) -> Path:
	destination = storage_dir / filename
	if not destination.exists():
		return destination

	stem = destination.stem
	suffix = destination.suffix
	counter = 1
	while True:
		candidate = storage_dir / f"{stem}_{counter}{suffix}"
		if not candidate.exists():
			return candidate
		counter += 1


def save_uploaded_stream(uploaded_file, original_name: str, storage_dir: Path) -> dict:
	clean_name = normalize_filename(original_name)
	if not has_allowed_extension(clean_name):
		return {
			"filename": original_name,
			"stored_as": None,
			"status": "rejected",
			"reason": "Only .zip, .sqlite, .sqlite3, .db, .pbf and .osm files are allowed",
		}

	# Choose target directory by extension: OSM/PBF files go to scripts/osmFiles
	suffix = Path(clean_name).suffix.lower()
	if suffix in ('.pbf', '.osm'):
		osm_dir = ensure_storage_dir(DEFAULT_OSM_DIR)
		destination = unique_destination(osm_dir, clean_name)
	else:
		destination = unique_destination(storage_dir, clean_name)

	with destination.open("wb") as handle:
		while True:
			chunk = uploaded_file.read(1024 * 1024)
			if not chunk:
				break
			handle.write(chunk)

	file_type = detect_file_type(destination)
	if file_type == "unknown":
		try:
			destination.unlink()
		except OSError:
			pass
		return {
			"filename": original_name,
			"stored_as": None,
			"status": "rejected",
			"reason": "Uploaded file is not a valid zip or sqlite file",
		}

	return {
		"filename": original_name,
		"stored_as": str(destination),
		"status": "stored",
		"file_type": file_type,
	}



def parse_uploaded_files(body: bytes, content_type: str):
	message = BytesParser(policy=policy.default).parsebytes(
		f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8") + body
	)

	if not message.is_multipart():
		return []

	files = []
	for part in message.iter_parts():
		disposition = part.get_content_disposition()
		if disposition != "form-data":
			continue
		field_name = part.get_param("name", header="content-disposition") or ""

		# Accept any form-data key as long as a filename is present.
		# This avoids hard-coding clients to use a specific key like "file".
		filename = part.get_filename()
		if not filename:
			continue

		payload = part.get_payload(decode=True) or b""
		files.append((field_name, filename, payload))

	return files



def build_response(status: str, body: dict, handler: BaseHTTPRequestHandler) -> None:
	payload = json.dumps(body, indent=2).encode("utf-8")
	handler.send_response(HTTPStatus.OK if status == "ok" else HTTPStatus.BAD_REQUEST)
	handler.send_header("Content-Type", "application/json; charset=utf-8")
	handler.send_header("Content-Length", str(len(payload)))
	handler.send_header("Access-Control-Allow-Origin", "*")
	handler.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	handler.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
	handler.end_headers()
	handler.wfile.write(payload)


class UploadHandler(BaseHTTPRequestHandler):
	storage_dir = DEFAULT_STORAGE_DIR
	n8n_webhook_url = DEFAULT_N8N_WEBHOOK_URL
	n8n_api_key = ""
	output_filename = "validation.json"
	rules_filename = "rules.json"

	def do_OPTIONS(self):
		self.send_response(HTTPStatus.OK)
		self.send_header("Access-Control-Allow-Origin", "*")
		self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
		self.end_headers()

	def do_GET(self):
		if self.path.rstrip("/") == "/health":
			build_response(
				"ok",
				{"status": "ok", "storage_dir": str(self.storage_dir)},
				self,
			)
			return

		build_response(
			"error",
			{"status": "error", "message": "Use POST /upload to send files"},
			self,
		)

	def do_POST(self):
		split_url = urllib.parse.urlsplit(self.path)
		request_path = split_url.path.rstrip("/")
		query_params = urllib.parse.parse_qs(split_url.query)
		mode = (query_params.get("mode", [""])[0] or "").strip().lower()

		log_event(
			"request_received",
			client=self.client_address[0],
			path=self.path,
			mode=mode,
			content_type=self.headers.get("Content-Type", ""),
			content_length=self.headers.get("Content-Length", "0"),
		)

		if request_path != "/upload":
			build_response(
				"error",
				{"status": "error", "message": "Unknown endpoint"},
				self,
			)
			return

		content_type = self.headers.get("Content-Type", "")
		if "multipart/form-data" not in content_type:
			build_response(
				"error",
				{"status": "error", "message": "Request must be multipart/form-data"},
				self,
			)
			return

		storage_dir = ensure_storage_dir(Path(self.storage_dir))
		content_length = self.headers.get("Content-Length", "0")
		try:
			body = self.rfile.read(int(content_length))
		except ValueError:
			build_response(
				"error",
				{"status": "error", "message": "Invalid Content-Length header"},
				self,
			)
			return

		file_items = parse_uploaded_files(body, content_type)
		log_event(
			"multipart_parsed",
			parts=[{"field": field_name, "filename": filename, "size_bytes": len(payload)} for field_name, filename, payload in file_items],
		)
		if not file_items:
			build_response(
				"error",
				{
					"status": "error",
					"message": "No file part found in multipart/form-data. Attach a file in any form-data key.",
				},
				self,
			)
			return

		results = []
		stored_count = 0
		for field_name, filename, payload in file_items:
			result = save_uploaded_stream(
				io.BytesIO(payload),
				filename,
				storage_dir,
			)
			log_event(
				"file_processed",
				field=field_name,
				filename=filename,
				status=result.get("status"),
				reason=result.get("reason"),
				stored_as=result.get("stored_as"),
				file_type=result.get("file_type"),
			)
			results.append(result)
			if result["status"] == "stored":
				stored_count += 1

		pipeline_triggers = []
		if self.n8n_webhook_url and mode == "uploadandvalidate":
			include_move_flag = True
			for result in results:
				if result.get("status") != "stored":
					continue
				if result.get("file_type") != "zip":
					continue

				trigger_result = trigger_validation_pipeline(
					webhook_url=self.n8n_webhook_url,
					zip_file_path=result.get("stored_as", ""),
					api_key=self.n8n_api_key or None,
					output_filename=self.output_filename,
					rules_filename=self.rules_filename,
					include_move_flag=include_move_flag,
				)
				pipeline_triggers.append(trigger_result)
				log_event("pipeline_trigger", **trigger_result)

		log_event("request_completed", stored_count=stored_count, total_files=len(file_items))

		build_response(
			"ok" if stored_count else "error",
			{
				"status": "success" if stored_count else "error",
				"storage_dir": str(storage_dir),
				"stored_count": stored_count,
				"results": results,
				"pipeline_triggers": pipeline_triggers,
			},
			self,
		)

	def log_message(self, format, *args):
		return


def build_parser() -> argparse.ArgumentParser:
	parser = argparse.ArgumentParser(description="Store uploaded zip or sqlite files in a fixed location.")
	parser.add_argument("--host", default="0.0.0.0", help="Host interface to bind to")
	parser.add_argument("--port", type=int, default=5000, help="Port to listen on")
	parser.add_argument(
		"--storage-dir",
		default=str(DEFAULT_STORAGE_DIR),
		help="Directory where uploaded files are stored",
	)
	parser.add_argument(
		"--n8n-webhook-url",
		default=DEFAULT_N8N_WEBHOOK_URL,
		help="n8n webhook URL to trigger after successful ZIP upload",
	)
	parser.add_argument(
		"--n8n-api-key",
		default="",
		help="Optional API key sent as Bearer token when triggering n8n",
	)
	parser.add_argument(
		"--output-filename",
		default="validation.json",
		help="Output filename included in trigger payload",
	)
	parser.add_argument(
		"--rules-filename",
		default="rules.json",
		help="Rules filename included in trigger payload",
	)
	return parser


def main() -> None:
	logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
	args = build_parser().parse_args()
	storage_dir = ensure_storage_dir(Path(args.storage_dir))
	UploadHandler.storage_dir = storage_dir
	UploadHandler.n8n_webhook_url = args.n8n_webhook_url
	UploadHandler.n8n_api_key = args.n8n_api_key
	UploadHandler.output_filename = args.output_filename
	UploadHandler.rules_filename = args.rules_filename
	server = ThreadingHTTPServer((args.host, args.port), UploadHandler)
	print(f"Listening on http://{args.host}:{args.port}")
	print(f"Saving uploads to {storage_dir}")
	try:
		server.serve_forever()
	except KeyboardInterrupt:
		pass
	finally:
		server.server_close()


if __name__ == "__main__":
	main()