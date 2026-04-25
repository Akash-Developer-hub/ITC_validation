#!/usr/bin/env python3
"""
OSM Validator

Usage:
  python osm_validator.py --file path/to/file.osm [--ref path/to/ref.osm] [--config rules.json] --output report.json

Requirements implemented:
- ID consistency (missing, duplicate, changed types vs reference)
- maxheight validation (meters only, rejects feet)
- boundary tag validation
- major road visibility validation
- hgv:conditional syntax validation
- JSON report output
- CLI with optional reference file and rule config

This script prefers `pyosmium` for streaming PBF/OSM parsing. If unavailable and input is .osm (XML), it falls back to iterative XML parsing.
"""

from __future__ import annotations
import argparse
import json
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, asdict
from typing import Dict, List, Optional, Set, Tuple

# Try to import pyosmium for fast streaming parsing of PBF/OSM
try:
    import osmium
    HAS_PYOSMIUM = True
except Exception:
    HAS_PYOSMIUM = False

# Basic day abbreviations
DAY_ABBREV = {"Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"}

# Major highways
MAJOR_HIGHWAYS = {"motorway", "trunk", "primary", "secondary"}

# Severity levels
SEV_ERROR = "error"
SEV_WARN = "warning"

@dataclass
class Issue:
    id: Optional[int]
    element_type: str
    issue_type: str
    message: str
    severity: str


@dataclass
class Summary:
    checked: int = 0
    errors: int = 0
    warnings: int = 0


class ValidationState:
    def __init__(self):
        self.issues: List[Issue] = []
        self.summary = Summary()
        self.seen_ids: Dict[Tuple[str, int], int] = defaultdict(int)  # (type, id) -> count

    def add_issue(self, id: Optional[int], element_type: str, issue_type: str, message: str, severity: str):
        self.issues.append(Issue(id=id, element_type=element_type, issue_type=issue_type, message=message, severity=severity))
        if severity == SEV_ERROR:
            self.summary.errors += 1
        else:
            self.summary.warnings += 1


# Helpers for maxheight parsing
RE_NUM = re.compile(r"^\s*([+-]?[0-9]*\.?[0-9]+)\s*(m|metres|meters)?\s*$", re.I)
RE_FEET = re.compile(r"\b(ft|feet)\b", re.I)
RE_MAXSPEED = re.compile(r"^\s*(\d+)\s*(km/h)?\s*$", re.I)


def parse_maxheight(value: str) -> Tuple[Optional[float], Optional[str]]:
    """Return (meters, error_message). If meters parsed, error_message is None."""
    if not value or not value.strip():
        return None, "Empty maxheight"

    if RE_FEET.search(value):
        return None, "Value appears to be in feet"

    m = RE_NUM.match(value)
    if m:
        num = float(m.group(1))
        return num, None

    # If it's numeric with unit 'm' present somewhere
    if 'm' in value.lower():
        try:
            digits = re.findall(r"[0-9]+(?:\.[0-9]+)?", value)
            if digits:
                return float(digits[0]), None
        except Exception:
            pass

    return None, f"Invalid maxheight format: '{value}'"


# Helpers for hgv:conditional parsing
RE_HGV_COND = re.compile(r"^(destination|no)\s*@\s*\(([^)]+)\)$", re.I)
RE_TIME_RANGE = re.compile(r"^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$")
RE_DAY_RANGE = re.compile(r"^([A-Za-z]{2})(?:-([A-Za-z]{2}))?$")

# Helpers for maxspeed parsing
RE_MAXSPEED = re.compile(r"^\s*(\d+)\s*(km/h)?\s*$", re.I)


def validate_hgv_conditional(value: str, allowed_days: Optional[Set[str]] = None) -> Optional[str]:
    """Return error message if invalid, otherwise None.
    `allowed_days` is the set of valid day abbreviations (e.g., {'Mo','Tu',...})."""
    if allowed_days is None:
        allowed_days = DAY_ABBREV
    # split multiple conditions by ';'
    parts = [p.strip() for p in value.split(';') if p.strip()]
    for part in parts:
        m = RE_HGV_COND.match(part)
        if not m:
            return f"Invalid conditional syntax: '{part}'"
        cond = m.group(2)
        # Multiple condition components separated by ',' or ' and '
        cond_parts = re.split(r"\s*,\s*|\s+and\s+", cond)
        for cp in cond_parts:
            cp = cp.strip()
            if RE_TIME_RANGE.match(cp):
                t1, t2 = RE_TIME_RANGE.match(cp).groups()
                try:
                    h1, mm1 = map(int, t1.split(':'))
                    h2, mm2 = map(int, t2.split(':'))
                    if not (0 <= h1 <= 23 and 0 <= mm1 <= 59 and 0 <= h2 <= 23 and 0 <= mm2 <= 59):
                        return f"Invalid time in conditional: '{cp}'"
                except Exception:
                    return f"Invalid time format in conditional: '{cp}'"
            else:
                # day ranges or lists
                sub = [s.strip() for s in cp.split(',') if s.strip()]
                for s in sub:
                    dr_match = RE_DAY_RANGE.match(s)
                    if dr_match:
                        d1 = dr_match.group(1)
                        d2 = dr_match.group(2)
                        if d1 not in allowed_days:
                            return f"Invalid day abbreviation: '{d1}'"
                        if d2 and d2 not in allowed_days:
                            return f"Invalid day abbreviation: '{d2}'"
                    else:
                        return f"Unknown conditional component: '{s}'"
    return None



def parse_maxspeed(value: str) -> Tuple[Optional[int], Optional[str]]:
    if not value or not value.strip():
        return None, "Empty maxspeed"
    if re.search(r"\b(mph)\b", value, re.I):
        return None, "Value appears to be in mph"
    if '~' in value or '>' in value or '<' in value:
        return None, "Contains invalid symbol"
    m = RE_MAXSPEED.match(value)
    if m:
        try:
            num = int(m.group(1))
            return num, None
        except Exception:
            return None, "Invalid integer"
    return None, f"Invalid maxspeed format: '{value}'"


def severity_for(config: dict, key: str) -> str:
    sev_map = config.get('severity', {}) if config else {}
    return sev_map.get(key, SEV_ERROR if key.endswith('_invalid') else SEV_WARN)


# ID reference loader (only IDs and types)
def load_reference_ids(path: str) -> Dict[Tuple[str, int], None]:
    refs = {}
    if HAS_PYOSMIUM:
        class RefHandler(osmium.SimpleHandler):
            def node(self, n):
                refs[("node", n.id)] = None
            def way(self, w):
                refs[("way", w.id)] = None
            def relation(self, r):
                refs[("relation", r.id)] = None
        h = RefHandler()
        h.apply_file(path, locations=False)
    else:
        # naive XML parsing (only for .osm)
        import xml.etree.ElementTree as ET
        for event, elem in ET.iterparse(path, events=("start",)):
            tag = elem.tag.split('}')[-1]
            if tag in ("node", "way", "relation"):
                id_attr = elem.get('id')
                if id_attr:
                    try:
                        refs[(tag, int(id_attr))] = None
                    except Exception:
                        pass
            elem.clear()
    return refs


# Primary validator using pyosmium if available
if HAS_PYOSMIUM:
    class OsmValidator(osmium.SimpleHandler):
        def __init__(self, state: ValidationState, ref_ids: Optional[Dict[Tuple[str,int],None]] = None, config: Optional[dict]=None):
            super().__init__()
            self.state = state
            self.ref_ids = ref_ids or {}
            self.config = config or {}
            # checks toggles and overrides
            self.checks = self.config.get('checks', {})
            self.major_highways = set(self.config.get('major_highways', list(MAJOR_HIGHWAYS)))
            self.day_abbrev = set(self.config.get('day_abbrev', list(DAY_ABBREV)))
            self.acceptable_highways = set(self.config.get('acceptable_highways', []))
            # Mode: 'basic' => presence-only, 'strict' => full value validation
            val_flag = self.config.get('validate_values')
            if 'mode' in self.config:
                self.mode = self.config.get('mode')
            else:
                # maintain backward compatibility with validate_values boolean
                self.mode = 'strict' if bool(val_flag) else 'basic'
            self.strict = (self.mode == 'strict')
            # maxheight practical range
            mh = self.config.get('maxheight', {})
            self.maxheight_min = float(mh.get('min', 2.0))
            self.maxheight_max = float(mh.get('max', 10.0))
            self.maxheight_required = bool(mh.get('required', False))
            # maxspeed ranges per highway
            self.maxspeed_ranges = self.config.get('maxspeed_ranges', {
                'motorway': [80,120],
                'trunk': [60,100],
                'primary': [50,80],
                'secondary': [40,70],
                'residential': [20,40]
            })

        def _check_id(self, element_type: str, oid: int):
            if self.checks.get('id_consistency', True):
                self.state.seen_ids[(element_type, oid)] += 1
                if self.state.seen_ids[(element_type, oid)] > 1:
                    self.state.add_issue(oid, element_type, 'duplicate_id', f'Duplicate {element_type} id {oid}', SEV_ERROR)

                # If a reference is provided, detect added IDs (present now but not in ref)
                if self.ref_ids:
                    if (element_type, oid) not in self.ref_ids:
                        self.state.add_issue(oid, element_type, 'id_added', f'ID {element_type}/{oid} present in input but not in reference', severity_for(self.config, 'id_added'))

        def node(self, n):
            self.state.summary.checked += 1
            self._check_id('node', n.id)
            tags = n.tags
            self._common_checks('node', n.id, tags)

        def way(self, w):
            self.state.summary.checked += 1
            self._check_id('way', w.id)
            tags = w.tags
            self._common_checks('way', w.id, tags)

        def relation(self, r):
            self.state.summary.checked += 1
            self._check_id('relation', r.id)
            tags = r.tags
            self._common_checks('relation', r.id, tags)

        def _common_checks(self, etype: str, oid: int, tags):
            # maxheight (WAYS only)
            if etype == 'way' and self.checks.get('maxheight', True):
                if 'maxheight' in tags:
                    if self.strict:
                        val = tags.get('maxheight')
                        meters, err = parse_maxheight(val)
                        if err:
                            self.state.add_issue(oid, etype, 'maxheight_invalid', f"Value '{val}': {err}", severity_for(self.config, 'maxheight_invalid'))
                        else:
                            if meters < self.maxheight_min or meters > self.maxheight_max:
                                self.state.add_issue(oid, etype, 'maxheight_unrealistic', f"Value '{val}' outside practical range", severity_for(self.config, 'maxheight_unrealistic'))
                    else:
                        # basic/presence mode: nothing to validate beyond presence
                        pass
                else:
                    if self.maxheight_required:
                        self.state.add_issue(oid, etype, 'maxheight_missing', 'Way missing maxheight tag', severity_for(self.config, 'maxheight_missing'))

            # boundary
            if self.checks.get('boundary', True):
                if tags.get('boundary'):
                    # require presence of admin_level tag
                    if not tags.get('admin_level'):
                        self.state.add_issue(oid, etype, 'admin_level_missing', 'Boundary element missing admin_level tag', severity_for(self.config, 'admin_level_missing'))
                    else:
                        if self.strict:
                            al = tags.get('admin_level')
                            try:
                                ai = int(al)
                                if ai < 2 or ai > 10:
                                    self.state.add_issue(oid, etype, 'boundary_incomplete', f'admin_level {ai} out of range', severity_for(self.config, 'boundary_incomplete'))
                            except Exception:
                                self.state.add_issue(oid, etype, 'boundary_incomplete', f'admin_level not numeric: {al}', severity_for(self.config, 'boundary_incomplete'))
                        else:
                            # presence-only: admin_level exists
                            pass
                else:
                    # no boundary tag — nothing to do
                    pass

            # major road visibility / highway classification
            if self.checks.get('highway', True) and etype == 'way':
                highway = tags.get('highway')
                if highway:
                    if not self.strict:
                        # basic mode: accept any highway value
                        pass
                    else:
                        # highway presence and allowed values
                        if highway not in self.major_highways and highway not in self.acceptable_highways:
                            self.state.add_issue(oid, etype, 'highway_uncommon', f"Uncommon highway value '{highway}'", severity_for(self.config, 'highway_uncommon'))
                else:
                    # no highway but has road-like tags
                    if tags.get('ref') or tags.get('maxspeed') or tags.get('name'):
                        self.state.add_issue(oid, etype, 'highway_missing', 'Way has road attributes but missing highway tag', severity_for(self.config, 'highway_missing'))

                # Maxspeed validation / presence
                if self.checks.get('maxspeed', True):
                    # require maxspeed for major highways
                    if highway in self.major_highways and 'maxspeed' not in tags:
                        self.state.add_issue(oid, etype, 'maxspeed_missing', 'Major highway missing maxspeed tag', severity_for(self.config, 'maxspeed_missing'))
                    if 'maxspeed' in tags:
                        if self.strict:
                            ms_raw = tags.get('maxspeed')
                            ms_val, ms_err = parse_maxspeed(ms_raw)
                            if ms_err:
                                self.state.add_issue(oid, etype, 'maxspeed_invalid', f"Value '{ms_raw}': {ms_err}", severity_for(self.config, 'maxspeed_invalid'))
                            else:
                                low, high = self.maxspeed_ranges.get(highway, [0,999])
                                if ms_val < low or ms_val > high:
                                    self.state.add_issue(oid, etype, 'maxspeed_unrealistic', f"{ms_val} km/h outside range for {highway}", severity_for(self.config, 'maxspeed_unrealistic'))
                        else:
                            # basic presence-only: accept existence
                            pass

                # HGV rules applying only to major highways
                if self.checks.get('hgv_conditional', True) and highway in self.major_highways:
                    # enforce base hgv presence for major highways regardless of mode
                    base = tags.get('hgv')
                    if not base:
                        self.state.add_issue(oid, etype, 'hgv_missing', 'Major highway missing hgv tag', severity_for(self.config, 'hgv_missing'))
                    else:
                        if self.strict:
                            if base.strip() != 'destination':
                                self.state.add_issue(oid, etype, 'hgv_invalid_for_major', 'hgv must be destination on major highways', severity_for(self.config, 'hgv_invalid_for_major'))
                    # conditional parsing/presence
                    if 'hgv:conditional' in tags:
                        raw = tags.get('hgv:conditional')
                        # require base tag when conditional present
                        if not base:
                            self.state.add_issue(oid, etype, 'hgv_conditional_requires_base', 'hgv:conditional present but base hgv tag missing', severity_for(self.config, 'hgv_conditional_requires_base'))
                        if self.strict:
                            m = re.match(r'^(destination|no)\s*@\s*\(([^)]+)\)$', raw)
                            if not m:
                                self.state.add_issue(oid, etype, 'hgv_conditional_invalid', f'Invalid conditional syntax: {raw}', severity_for(self.config, 'hgv_conditional_invalid'))
                            else:
                                err = validate_hgv_conditional(raw, allowed_days=self.day_abbrev)
                                if err:
                                    self.state.add_issue(oid, etype, 'hgv_conditional_invalid', err, severity_for(self.config, 'hgv_conditional_invalid'))
                                else:
                                    # check meaningful override: if conditional value equals base, it's redundant
                                    val = re.match(r'^(destination|no)', raw, re.I).group(1).lower()
                                    if base and base.strip().lower() == val:
                                        self.state.add_issue(oid, etype, 'hgv_conditional_redundant', 'hgv:conditional does not change base hgv', severity_for(self.config, 'hgv_conditional_redundant'))
                        else:
                            # basic: require base and accept conditional presence
                            pass

            # standalone hgv:conditional presence handled above; nothing further here


else:
    # Fallback XML parser (simpler checks) - only for .osm XML files
    import xml.etree.ElementTree as ET

    class OsmValidator:
        def __init__(self, state: ValidationState, ref_ids: Optional[Dict[Tuple[str,int],None]] = None, config: Optional[dict]=None):
            self.state = state
            self.ref_ids = ref_ids or {}
            self.config = config or {}
            self.checks = self.config.get('checks', {})
            self.major_highways = set(self.config.get('major_highways', list(MAJOR_HIGHWAYS)))
            self.acceptable_highways = set(self.config.get('acceptable_highways', []))
            self.day_abbrev = set(self.config.get('day_abbrev', list(DAY_ABBREV)))
            # mode handling (basic/strict) with backward compatibility
            val_flag = self.config.get('validate_values')
            if 'mode' in self.config:
                self.mode = self.config.get('mode')
            else:
                self.mode = 'strict' if bool(val_flag) else 'basic'
            self.strict = (self.mode == 'strict')
            mh = self.config.get('maxheight', {})
            self.maxheight_min = float(mh.get('min', 2.0))
            self.maxheight_max = float(mh.get('max', 10.0))
            self.maxheight_required = bool(mh.get('required', False))
            self.maxspeed_ranges = self.config.get('maxspeed_ranges', {
                'motorway': [80,120],
                'trunk': [60,100],
                'primary': [50,80],
                'secondary': [40,70],
                'residential': [20,40]
            })

        def apply(self, path: str):
            for event, elem in ET.iterparse(path, events=("start", "end")):
                tag = elem.tag.split('}')[-1]
                if event == 'start' and tag in ('node','way','relation'):
                    try:
                        oid = int(elem.get('id'))
                    except Exception:
                        oid = None
                    tags = {}
                    for child in elem:
                        if child.tag.split('}')[-1] == 'tag':
                            k = child.get('k')
                            v = child.get('v')
                            if k:
                                tags[k] = v
                    self.state.summary.checked += 1
                    if oid is not None:
                        key = (tag, oid)
                        self.state.seen_ids[key] += 1
                        if self.state.seen_ids[key] > 1:
                            self.state.add_issue(oid, tag, 'duplicate_id', f'Duplicate {tag} id {oid}', SEV_ERROR)
                        # detect added IDs compared to reference
                        if self.ref_ids and key not in self.ref_ids:
                            self.state.add_issue(oid, tag, 'id_added', f'ID {tag}/{oid} present in input but not in reference', severity_for(self.config, 'id_added'))
                    # run same checks as above
                    # maxheight (ways only)
                    if tag == 'way' and self.checks.get('maxheight', True):
                        if 'maxheight' in tags:
                            if self.strict:
                                meters, err = parse_maxheight(tags.get('maxheight'))
                                if err:
                                    self.state.add_issue(oid, tag, 'maxheight_invalid', f"Value '{tags.get('maxheight')}': {err}", severity_for(self.config, 'maxheight_invalid'))
                                else:
                                    if meters < self.maxheight_min or meters > self.maxheight_max:
                                        self.state.add_issue(oid, tag, 'maxheight_unrealistic', f"Value '{tags.get('maxheight')}' outside practical range", severity_for(self.config, 'maxheight_unrealistic'))
                            else:
                                # presence-only: nothing to validate
                                pass
                        else:
                            if self.maxheight_required:
                                self.state.add_issue(oid, tag, 'maxheight_missing', 'Way missing maxheight tag', severity_for(self.config, 'maxheight_missing'))

                    if self.checks.get('boundary', True):
                        if tags.get('boundary'):
                            if not tags.get('admin_level'):
                                self.state.add_issue(oid, tag, 'admin_level_missing', 'Administrative boundary missing admin_level', severity_for(self.config, 'admin_level_missing'))
                            else:
                                if self.strict:
                                    al = tags.get('admin_level')
                                    try:
                                        ai = int(al)
                                        if ai < 2 or ai > 10:
                                            self.state.add_issue(oid, tag, 'boundary_incomplete', f'admin_level {ai} out of range', severity_for(self.config, 'boundary_incomplete'))
                                    except Exception:
                                        self.state.add_issue(oid, tag, 'boundary_incomplete', f'admin_level not numeric: {al}', severity_for(self.config, 'boundary_incomplete'))
                                else:
                                    pass
                        else:
                            pass

                    # highway presence and related checks (ways only)
                    if tag == 'way' and self.checks.get('highway', True):
                        highway = tags.get('highway')
                        if highway:
                            if self.strict and highway not in self.major_highways and highway not in self.acceptable_highways:
                                self.state.add_issue(oid, tag, 'highway_uncommon', f"Uncommon highway value '{highway}'", severity_for(self.config, 'highway_uncommon'))
                        else:
                            if tags.get('ref') or tags.get('maxspeed') or tags.get('name'):
                                self.state.add_issue(oid, tag, 'highway_missing', 'Way has road attributes but missing highway tag', severity_for(self.config, 'highway_missing'))

                        # maxspeed
                        if self.checks.get('maxspeed', True):
                            # require maxspeed on major highways
                            if highway in self.major_highways and 'maxspeed' not in tags:
                                self.state.add_issue(oid, tag, 'maxspeed_missing', 'Major highway missing maxspeed tag', severity_for(self.config, 'maxspeed_missing'))
                            if 'maxspeed' in tags:
                                if self.strict:
                                    ms_raw = tags.get('maxspeed')
                                    ms_val, ms_err = parse_maxspeed(ms_raw)
                                    if ms_err:
                                        self.state.add_issue(oid, tag, 'maxspeed_invalid', f"Value '{ms_raw}': {ms_err}", severity_for(self.config, 'maxspeed_invalid'))
                                    else:
                                        low, high = self.maxspeed_ranges.get(highway, [0,999])
                                        if ms_val < low or ms_val > high:
                                            self.state.add_issue(oid, tag, 'maxspeed_unrealistic', f"{ms_val} km/h outside range for {highway}", severity_for(self.config, 'maxspeed_unrealistic'))
                                else:
                                    pass

                        # hgv rules for major highways
                        if self.checks.get('hgv_conditional', True) and tags.get('highway') in self.major_highways:
                            base = tags.get('hgv')
                            if not base:
                                self.state.add_issue(oid, tag, 'hgv_missing', 'Major highway missing hgv tag', severity_for(self.config, 'hgv_missing'))
                            else:
                                if self.strict:
                                    if base.strip() != 'destination':
                                        self.state.add_issue(oid, tag, 'hgv_invalid_for_major', 'hgv must be destination on major highways', severity_for(self.config, 'hgv_invalid_for_major'))
                            if 'hgv:conditional' in tags:
                                raw = tags.get('hgv:conditional')
                                if not base:
                                    self.state.add_issue(oid, tag, 'hgv_conditional_requires_base', 'hgv:conditional present but base hgv tag missing', severity_for(self.config, 'hgv_conditional_requires_base'))
                                if self.strict:
                                    m = re.match(r'^(destination|no)\s*@\s*\(([^)]+)\)$', raw)
                                    if not m:
                                        self.state.add_issue(oid, tag, 'hgv_conditional_invalid', f'Invalid conditional syntax: {raw}', severity_for(self.config, 'hgv_conditional_invalid'))
                                    else:
                                        err = validate_hgv_conditional(raw, allowed_days=self.day_abbrev)
                                        if err:
                                            self.state.add_issue(oid, tag, 'hgv_conditional_invalid', err, severity_for(self.config, 'hgv_conditional_invalid'))
                                        else:
                                            val = re.match(r'^(destination|no)', raw, re.I).group(1).lower()
                                            if base and base.strip().lower() == val:
                                                self.state.add_issue(oid, tag, 'hgv_conditional_redundant', 'hgv:conditional does not change base hgv', severity_for(self.config, 'hgv_conditional_redundant'))
                                else:
                                    pass
                if event == 'end':
                    elem.clear()


def load_config(path: Optional[str]) -> Dict:
    if not path:
        return {}
    try:
        with open(path, 'r', encoding='utf-8') as fh:
            return json.load(fh)
    except Exception:
        return {}


def run_validation(input_path: str, ref_path: Optional[str], config_path: Optional[str]) -> Dict:
    state = ValidationState()
    config = load_config(config_path)
    ref_ids = None
    if ref_path:
        ref_ids = load_reference_ids(ref_path)

    if HAS_PYOSMIUM:
        handler = OsmValidator(state=state, ref_ids=ref_ids, config=config)
        handler.apply_file(input_path, locations=False)
    else:
        handler = OsmValidator(state=state, ref_ids=ref_ids, config=config)
        handler.apply(input_path)

    # If a reference was provided, detect IDs present in reference but missing in input
    if ref_ids:
        for key in ref_ids.keys():
            if key not in state.seen_ids:
                etype, oid = key
                state.add_issue(oid, etype, 'id_missing', f'ID {etype}/{oid} present in reference but missing in input', severity_for(config, 'id_missing'))

    report = {
        'errors': [asdict(i) for i in state.issues if i.severity == SEV_ERROR],
        'warnings': [asdict(i) for i in state.issues if i.severity == SEV_WARN],
        'summary': {
            'checked': state.summary.checked,
            'errors': state.summary.errors,
            'warnings': state.summary.warnings,
        }
    }
    return report


def main():
    parser = argparse.ArgumentParser(description='Validate OSM files')
    parser.add_argument('--file', '-f', required=True, help='Path to OSM (.osm or .pbf) file')
    parser.add_argument('--ref', '-r', required=False, help='Optional reference OSM file to compare IDs')
    parser.add_argument('--config', '-c', required=False, help='Optional JSON rules config to enable/disable checks')
    parser.add_argument('--output', '-o', required=False, help='Output JSON file (defaults to stdout)')
    args = parser.parse_args()

    report = run_validation(args.file, args.ref, args.config)
    out_text = json.dumps(report, indent=2)
    if args.output:
        with open(args.output, 'w', encoding='utf-8') as fh:
            fh.write(out_text)
        print(f"Wrote report to {args.output}")
    else:
        print(out_text)


if __name__ == '__main__':
    main()
