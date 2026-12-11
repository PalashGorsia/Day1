"""Loads and parses Markdown playbooks with embedded structured specifications."""

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List

import config


@dataclass
class Playbook:
    domain: str
    display_name: str
    filepath: Path
    raw_markdown: str
    read_tools: List[str]
    write_tools: List[str]
    required_fields: List[Dict[str, Any]]
    optional_fields: List[Dict[str, Any]]
    validation_loop: Dict[str, Any] = field(default_factory=dict)

    @property
    def required_field_names(self) -> List[str]:
        return [f["name"] for f in self.required_fields]

    def get_field_spec(self, field_name: str) -> Dict[str, Any]:
        for f in self.required_fields + self.optional_fields:
            if f["name"] == field_name:
                return f
        return {"name": field_name, "label": field_name, "prompt": f"Please provide {field_name}."}


class PlaybookLoader:
    """Loads playbooks from the playbooks/ directory so the agent reads rules at runtime."""

    def __init__(self, playbooks_dir: Path = config.PLAYBOOKS_DIR):
        self.playbooks_dir = Path(playbooks_dir)
        self._cache: Dict[str, Playbook] = {}

    def load_all(self, reload: bool = False) -> Dict[str, Playbook]:
        if self._cache and not reload:
            return self._cache
        loaded: Dict[str, Playbook] = {}
        for md_path in sorted(self.playbooks_dir.glob("*_playbook.md")):
            pb = self._parse_playbook(md_path)
            loaded[pb.domain] = pb
        self._cache = loaded
        return loaded

    def get(self, domain: str) -> Playbook:
        playbooks = self.load_all()
        if domain not in playbooks:
            raise ValueError(f"No playbook found for domain '{domain}'. Available: {list(playbooks.keys())}")
        return playbooks[domain]

    def _parse_playbook(self, path: Path) -> Playbook:
        raw = path.read_text(encoding="utf-8")
        json_match = re.search(r"```json\s*(\{.*?\})\s*```", raw, re.DOTALL)
        if not json_match:
            raise ValueError(f"Playbook {path} is missing a ```json ... ``` specification block.")
        spec = json.loads(json_match.group(1))
        return Playbook(
            domain=spec["domain"],
            display_name=spec.get("display_name", spec["domain"].title()),
            filepath=path,
            raw_markdown=raw,
            read_tools=spec.get("read_tools", []),
            write_tools=spec.get("write_tools", []),
            required_fields=spec.get("required_fields", []),
            optional_fields=spec.get("optional_fields", []),
            validation_loop=spec.get("validation_loop", {}),
        )
