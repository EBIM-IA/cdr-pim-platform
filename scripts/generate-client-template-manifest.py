#!/usr/bin/env python3
"""Generate the source-traceable local catalogue manifest from a PIM workbook.

Usage:
    python3 scripts/generate-client-template-manifest.py INPUT.xlsx [OUTPUT.json]
    python3 scripts/generate-client-template-manifest.py --schema-only INPUT.xlsx OUTPUT.json

The JSON is deterministic runtime input for local/test data. Spreadsheet parsing deliberately
stays outside the API runtime. Source anomalies which can be handled without inventing data are
preserved as structured diagnostics instead of being silently repaired.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter


SEARCH_SHEETS = ("CATEGORIAS-BUSQUEDA", "BUSQUEDA")
NON_TEMPLATE_SHEETS = {
    *SEARCH_SHEETS,
    "REPORTE ATRIBUTOS",
    "REPORTE-GENERAL(RESULTADOS)",
    "REPORTE-RESULTADOS DE PERIODO",
    "CODIGO UNIFICADOR",
    "OEM",
    "HOMOLOGOS",
    "APLICACIONES",
}
ASSET_CHARACTERS = {"ARCHIVO", "IMAGEN", "ARCHIVO / IMAGEN", "ARCHIVO/IMAGEN"}
BASE_KEYS = {
    "codigo articulo": "codigo_articulo",
    "codigo de articulo": "codigo_articulo",
    "codigo articulo cdr": "codigo_articulo",
    "codigo de articulo cdr": "codigo_articulo",
    "codigo proveedor": "codigo_proveedor",
    "codigo de proveedor": "codigo_proveedor",
    "codigo unificador": "codigo_unificador",
    "categoria principal": "categoria_principal",
    "categoria segundo nivel": "categoria_segundo_nivel",
    "categoria tercer nivel": "categoria_tercer_nivel",
    "linea": "linea",
    "codigo de linea": "linea",
    "tipo de aplicacion": "tipo_aplicacion",
    "aplicacion": "aplicacion",
    "marca": "marca",
    "marca de articulo": "marca",
    "marca vehiculo": "marca_vehiculo",
    "modelo": "modelo",
    "tipo": "tipo",
    "combustible": "combustible",
    "traccion": "traccion",
    "cilindraje": "cilindraje",
    "ano desde": "ano_desde",
    "ano hasta": "ano_hasta",
    "area": "area",
    "subarea": "subarea",
    "estado": "estado",
    "estado sku": "estado_sku",
    "sku asociados": "sku_asociados",
    "fuente": "fuente",
    "codigo oem": "codigo_oem",
    "codigp oem": "codigo_oem",
    "codigo homologo": "codigo_homologo",
    "marca homologo": "marca_homologo",
    "codigo de fabrica": "codigo_fabrica",
    "ean": "codigo_ean",
    "grupo": "grupo",
    "homologos": "homologos",
    "oem": "oem",
    "frecuencia": "frecuencia_articulo",
    "ecommerce": "ecommerce",
    "bloqueado venta": "bloqueado_venta",
    "bloqueado compra": "bloqueado_compra",
    "especificacion tecnica observacion": "especificacion_observacion",
    "especificacion observacion": "especificacion_observacion",
}
BASE_ERP_KEYS = {
    "codigo_articulo",
    "codigo_proveedor",
    "codigo_unificador",
    "categoria_principal",
    "categoria_segundo_nivel",
    "categoria_tercer_nivel",
    "linea",
    "tipo_aplicacion",
    "marca",
    "frecuencia_articulo",
    "ecommerce",
    "bloqueado_venta",
    "bloqueado_compra",
    "especificacion_observacion",
}
EMPTY_MARKERS = {"", "-", "none"}
BROKEN_MARKER = re.compile(r"^#(?:value!|ref!|div/0!|name\?|n/a|num!|null!)$", re.I)


def cell_text(value: object) -> str:
    if value is None:
        return ""
    return str(value).replace("_x000D_", "").strip()


def fold(value: object) -> str:
    normalized = unicodedata.normalize("NFKD", cell_text(value))
    without_marks = "".join(char for char in normalized if not unicodedata.combining(char))
    return re.sub(r"\s+", " ", without_marks).strip().casefold()


def words(value: object) -> str:
    return re.sub(r"[^a-z0-9]+", " ", fold(value)).strip()


def slug(value: object, limit: int = 100) -> str:
    return re.sub(r"[^a-z0-9]+", "-", fold(value)).strip("-")[:limit]


def attribute_key(value: object) -> str:
    normalized = words(value)
    return BASE_KEYS.get(normalized, normalized.replace(" ", "_")[:100])


def yes(value: object) -> bool:
    return fold(value) in {"si", "s", "genera el sistema"}


def source_authority(value: object, key: str) -> str:
    if key in BASE_ERP_KEYS:
        return "erp"
    normalized = fold(value)
    if "erp" in normalized:
        return "erp"
    if "genera el sistema" in normalized:
        return "calculated"
    return "pim"


def is_broken_marker(value: object) -> bool:
    return bool(BROKEN_MARKER.fullmatch(cell_text(value)))


def meaningful(value: object) -> bool:
    return fold(value) not in EMPTY_MARKERS and not is_broken_marker(value)


def parse_number(value: object) -> float | int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value
    raw = cell_text(value).replace(" ", "").replace(",", ".")
    if not re.fullmatch(r"[-+]?\d+(?:\.\d+)?", raw):
        return None
    parsed = float(raw)
    return int(parsed) if parsed.is_integer() else parsed


def parse_boolean(value: object) -> bool | None:
    if isinstance(value, bool):
        return value
    normalized = fold(value)
    if normalized in {"si", "s"}:
        return True
    if normalized in {"no", "n"}:
        return False
    return None


def normalize_template_number(value: object) -> str | None:
    if value is None or not meaningful(value):
        return None
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    raw = cell_text(value).rstrip(".")
    match = re.fullmatch(r"(\d+)(?:\.(\d+))?", raw)
    if not match:
        return raw
    return match.group(1) + (f".{match.group(2)}" if match.group(2) else "")


def category_number(variant_key: str) -> str:
    return variant_key.split(".", 1)[0]


def explicit_unit(label: str) -> str | None:
    normalized = fold(label).replace("º", "°")
    candidates = [
        (r"(?:\[|\(|\s)mm(?:\]|\)|\s|:|$)", "mm"),
        (r"(?:\[|\(|\s)kg(?:\]|\)|\s|:|$)", "kg"),
        (r"(?:\[|\(|\s)lb(?:\]|\)|\s|:|$)", "lb"),
        (r"(?:\[|\(|\s)in(?:\]|\)|\s|:|$)", "in"),
        (r"(?:\[|\(|\s)m(?:\]|\)|\s|:|$)", "m"),
        (r"(?:\[|\(|\s)nm(?:\]|\)|\s|:|$)", "Nm"),
        (r"(?:\[|\(|\s)°c(?:\]|\)|\s|:|$)", "°C"),
    ]
    return next((unit for pattern, unit in candidates if re.search(pattern, normalized)), None)


def asset_type(label: str) -> str | None:
    normalized = words(label)
    if "msds" in normalized or "seguridad" in normalized:
        return "MSDS"
    if "certificado" in normalized:
        return "CERT"
    if "fotografia" in normalized or "foto" in normalized:
        return "FOTO"
    if "plano" in normalized:
        return "PLANO"
    if "ficha tecnica" in normalized:
        return "FT"
    return None


def sheet_number(title: str) -> str | None:
    match = re.match(r"^\s*(\d+(?:\.\d+)?)\.?", title)
    return normalize_template_number(match.group(1)) if match else None


def sheet_name(title: str) -> str:
    return re.sub(r"^\s*\d+(?:\.\d+)?\.?\s*", "", title).strip()


class Diagnostics:
    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []

    def add(
        self,
        code: str,
        message: str,
        *,
        sheet: str | None = None,
        location: str | None = None,
        count: int | None = None,
        details: list[str] | None = None,
    ) -> None:
        item: dict[str, Any] = {"severity": "warning", "code": code, "message": message}
        if sheet:
            item["sheet"] = sheet
        if location:
            item["location"] = location
        if count is not None:
            item["count"] = count
        if details:
            item["details"] = details
        self.items.append(item)


def unique_slug(path: list[str], used: dict[str, list[str]]) -> str:
    candidate = slug(" ".join(path)) or "categoria"
    previous = used.get(candidate)
    if previous is None or previous == path:
        used[candidate] = path
        return candidate
    suffix = hashlib.sha1("/".join(path).encode("utf-8")).hexdigest()[:6]
    candidate = f"{candidate[:93]}-{suffix}"
    used[candidate] = path
    return candidate


def read_search_matrix(book: Any, diagnostics: Diagnostics) -> list[dict[str, Any]]:
    search_sheet_name = next((name for name in SEARCH_SHEETS if name in book.sheetnames), None)
    if not search_sheet_name:
        raise ValueError("No se encontró CATEGORIAS-BUSQUEDA ni BUSQUEDA")
    sheet = book[search_sheet_name]
    leaf_categories_by_path: dict[tuple[str, ...], dict[str, Any]] = {}
    for row, cells in enumerate(sheet.iter_rows(min_row=2, max_col=10, values_only=True), 2):
        values = (None, *cells)  # Keep one-based indices for the two matrix layouts.
        if search_sheet_name == "CATEGORIAS-BUSQUEDA":
            levels = [cell_text(values[column]) for column in range(1, 4)]
            application_column, priority_start, number_column, observation_column = 4, 5, 9, 10
        else:
            # Compatibility with the first PIM workbook, which had a single category level.
            levels = [cell_text(values[2])]
            application_column, priority_start, number_column, observation_column = 3, 4, 1, 0
        if not any(levels):
            continue
        path = [level for level in levels if level]
        if len(path) != len(levels):
            diagnostics.add(
                "INCOMPLETE_CATEGORY_PATH",
                "La categoría no contiene todos los niveles declarados por la matriz.",
                sheet=sheet.title,
                location=f"fila {row}",
                details=levels,
            )
        key = tuple(fold(level) for level in path)
        existing = leaf_categories_by_path.get(key)
        if existing:
            existing["sourceRows"].append(row)
            diagnostics.add(
                "DUPLICATE_CATEGORY_PATH",
                "La ruta de categoría aparece más de una vez; se consolidó sin crear otra categoría.",
                sheet=sheet.title,
                location=f"filas {existing['excelRow']}, {row}",
                details=path,
            )
            continue
        priorities = {
            "tecdoc": values[priority_start],
            "fabricante": values[priority_start + 1],
            "archivo": values[priority_start + 2],
            "manual": values[priority_start + 3],
        }
        source_priority: dict[str, int] = {}
        invalid_priorities: list[str] = []
        used_priorities: set[int] = set()
        for priority_name, value in priorities.items():
            if not isinstance(value, (int, float)):
                continue
            parsed_priority = int(value)
            if parsed_priority not in {1, 2, 3, 4} or parsed_priority in used_priorities:
                invalid_priorities.append(f"{priority_name}={cell_text(value)}")
                continue
            source_priority[priority_name] = parsed_priority
            used_priorities.add(parsed_priority)
        if invalid_priorities:
            diagnostics.add(
                "INVALID_SOURCE_PRIORITY",
                "Se ignoraron prioridades de fuente fuera de 1-4 o repetidas.",
                sheet=sheet.title,
                location=f"fila {row}",
                details=invalid_priorities,
            )
        observation = (
            cell_text(values[observation_column]) if observation_column else ""
        )
        number = normalize_template_number(values[number_column])
        record = {
            "excelRow": row,
            "sourceRows": [row],
            "categoryNumber": category_number(number) if number else None,
            "name": path[-1],
            "categoryPath": path,
            "application": cell_text(values[application_column]) or None,
            "sourcePriority": source_priority,
            "observation": observation or None,
        }
        leaf_categories_by_path[key] = record
        if observation:
            diagnostics.add(
                "SOURCE_OBSERVATION",
                "La matriz contiene una observación que requiere revisión funcional.",
                sheet=sheet.title,
                location=f"fila {row}",
                details=[observation],
            )
    categories_by_path: dict[tuple[str, ...], dict[str, Any]] = {}
    used_slugs: dict[str, list[str]] = {}
    for leaf in leaf_categories_by_path.values():
        parent_slug: str | None = None
        for level in range(1, len(leaf["categoryPath"]) + 1):
            path = leaf["categoryPath"][:level]
            key = tuple(fold(part) for part in path)
            category = categories_by_path.get(key)
            if category is None:
                category = (
                    leaf
                    | {
                        "sourceRows": list(leaf["sourceRows"]),
                        "name": path[-1],
                        "slug": unique_slug(path, used_slugs),
                        "level": level,
                        "parentSlug": parent_slug,
                        "categoryPath": path,
                    }
                    if level == len(leaf["categoryPath"])
                    else {
                        "excelRow": leaf["excelRow"],
                        "sourceRows": list(leaf["sourceRows"]),
                        "categoryNumber": None,
                        "name": path[-1],
                        "slug": unique_slug(path, used_slugs),
                        "level": level,
                        "parentSlug": parent_slug,
                        "categoryPath": path,
                        "application": None,
                        "sourcePriority": {},
                        "observation": None,
                    }
                )
                categories_by_path[key] = category
            else:
                category["sourceRows"] = sorted(
                    {*category["sourceRows"], *leaf["sourceRows"]}
                )
            parent_slug = category["slug"]
    return list(categories_by_path.values())


def relation_rows(sheet: Any, diagnostics: Diagnostics) -> list[dict[str, object]]:
    header_row = 10
    rows = sheet.iter_rows(min_row=header_row, values_only=True)
    headers = [attribute_key(value) for value in next(rows, ())]
    records: list[dict[str, object]] = []
    broken_locations: list[str] = []
    for row, cells in enumerate(rows, header_row + 1):
        record: dict[str, object] = {}
        for column, (key, value) in enumerate(zip(headers, cells), 1):
            if is_broken_marker(value):
                broken_locations.append(f"{get_column_letter(column)}{row}")
                continue
            if not key or not meaningful(value):
                continue
            parsed = parse_number(value) if key in {"ano_desde", "ano_hasta"} else None
            record[key] = parsed if parsed is not None else value
        if record:
            records.append(record)
    if broken_locations:
        diagnostics.add(
            "BROKEN_MARKER_IGNORED",
            "Se ignoraron marcadores de error de Excel en la relación.",
            sheet=sheet.title,
            count=len(broken_locations),
            details=broken_locations[:20],
        )
    return records


def build_manifest(source_path: Path, *, schema_only: bool = False) -> dict[str, Any]:
    source_hash = hashlib.sha256(source_path.read_bytes()).hexdigest()
    book = load_workbook(source_path, data_only=True, read_only=True)
    try:
        return extract_manifest(book, source_path, source_hash, schema_only)
    finally:
        book.close()


def extract_manifest(book: Any, source_path: Path, source_hash: str, schema_only: bool) -> dict[str, Any]:
    diagnostics = Diagnostics()
    if schema_only:
        diagnostics.add(
            "SCHEMA_ONLY",
            "Solo estructura. Se excluyeron los productos de ejemplo y las hojas de relaciones.",
        )
    categories = read_search_matrix(book, diagnostics)
    categories_by_number = {
        category["categoryNumber"]: category
        for category in categories
        if category["categoryNumber"] is not None
    }

    raw_templates: list[dict[str, Any]] = []
    occurrences: dict[str, list[dict[str, Any]]] = defaultdict(list)
    used_template_slugs: set[str] = set()

    for sheet in book.worksheets:
        if sheet.title in NON_TEMPLATE_SHEETS:
            continue
        variant_key = sheet_number(sheet.title)
        if not variant_key:
            diagnostics.add(
                "NON_TEMPLATE_SHEET_SKIPPED",
                "La hoja no tiene número de plantilla y fue excluida.",
                sheet=sheet.title,
            )
            continue
        base_number = category_number(variant_key)
        category = categories_by_number.get(base_number)
        if category is None:
            raise ValueError(
                f"{sheet.title}: no existe categoría para el número de plantilla {base_number}"
            )
        # Read the rules once. Random access on a streaming worksheet rescans the XML.
        remaining = sheet.iter_rows(values_only=True)
        rules: dict[int, tuple[Any, ...]] = {}
        for header_row, cells in enumerate(remaining, 1):
            if header_row > 20:
                raise ValueError(f"{sheet.title}: no se encontró la fila de encabezados")
            rules[header_row] = (None, *cells)
            if any(attribute_key(value) == "codigo_articulo" for value in cells):
                break
        else:
            raise ValueError(f"{sheet.title}: no se encontró la fila de encabezados")
        columns = range(1, len(rules[header_row]))
        placeholders = [c for c in columns if words(rules[header_row][c]) == "predeterminado"]
        section_labels: dict[int, str] = {}
        if len(placeholders) > 1:
            # These are slots for different sections. Keep their individual permissions and values.
            for col in placeholders:
                heading = cell_text(rules[header_row - 1][col])
                section = re.split(r"[(/]", re.sub(r"^\d+[.]?\s*", "", heading), maxsplit=1)[0].strip()
                if not words(section) or words(section) in {words(v) for v in section_labels.values()}:
                    raise ValueError(f"{sheet.title}: Predeterminado sin sección única")
                section_labels[col] = section
            diagnostics.add(
                "PLACEHOLDERS_BY_SECTION",
                "Se distinguieron los campos Predeterminado por el título de su sección.",
                sheet=sheet.title,
                details=[f"{get_column_letter(c)}{header_row}: {v}" for c, v in section_labels.items()],
            )
        source_rows = [] if schema_only else [
            (row, (None, *cells)) for row, cells in enumerate(remaining, header_row + 1)
            if any(value is not None for value in cells)
        ]
        template_name = sheet_name(sheet.title)
        template_slug = f"{category['slug']}--{variant_key.replace('.', '-')}"
        if template_slug in used_template_slugs:
            raise ValueError(f"Slug de plantilla duplicado: {template_slug}")
        used_template_slugs.add(template_slug)
        if fold(template_name) != fold(category["name"]):
            diagnostics.add(
                "TEMPLATE_CATEGORY_NAME_DIFFERENCE",
                "El nombre de la hoja no coincide exactamente con la categoría mapeada; no se autocorrigió.",
                sheet=sheet.title,
                location=f"{category['slug']} (fila {category['excelRow']})",
                details=[template_name, category["name"]],
            )

        unlabeled_columns = [
            get_column_letter(c) for c in columns
            if c >= 3 and not cell_text(rules[header_row][c]) and (
                any(meaningful(rule[c]) for rule in rules.values())
                or any(meaningful(values[c]) for _, values in source_rows)
            )
        ]
        if unlabeled_columns:
            diagnostics.add(
                "UNLABELED_COLUMNS_IGNORED",
                "Se ignoraron columnas con contenido pero sin encabezado.",
                sheet=sheet.title,
                count=len(unlabeled_columns),
                details=unlabeled_columns,
            )

        attributes: list[dict[str, Any]] = []
        assets: list[dict[str, Any]] = []
        broken_locations: list[str] = []
        incomplete_fields: list[str] = []
        for column in columns:
            label = cell_text(rules[header_row][column])
            if column in section_labels:
                label = f"{label} · {section_labels[column]}"
            if not label:
                continue
            character = cell_text(rules[1][column]).upper()
            requirement = cell_text(rules[2][column])
            if words(label) == "peso kg" and character in ASSET_CHARACTERS:
                diagnostics.add(
                    "WEIGHT_ASSET_TYPE",
                    "Peso [kg] figura como archivo o imagen. Se conserva como texto para revisión.",
                    sheet=sheet.title, location=f"{get_column_letter(column)}1",
                    details=[character],
                )
                character = "ALFANUMERICO"
            inferred_asset = asset_type(label)
            if character in ASSET_CHARACTERS or inferred_asset:
                if not inferred_asset:
                    diagnostics.add(
                        "UNMAPPED_ASSET",
                        "El encabezado no identifica un tipo de archivo del PIM. Pendiente de revisión.",
                        sheet=sheet.title, location=f"{get_column_letter(column)}1", details=[label, character],
                    )
                elif inferred_asset in {item["type"] for item in assets}:
                    diagnostics.add(
                        "SHARED_ASSET_TYPE",
                        "Varios encabezados corresponden al mismo tipo de archivo del PIM.",
                        sheet=sheet.title, location=f"{get_column_letter(column)}{header_row}",
                        details=[label, inferred_asset],
                    )
                    if fold(requirement) == "obligatorio":
                        next(item for item in assets if item["type"] == inferred_asset)["required"] = True
                else:
                    assets.append(
                        {"type": inferred_asset, "required": fold(requirement) == "obligatorio"}
                    )
                continue
            if not character or not requirement:
                incomplete_fields.append(f"{get_column_letter(column)}{header_row}")
            candidate_key = attribute_key(label)
            identity = candidate_key if candidate_key in BASE_ERP_KEYS or candidate_key == "codigo_ean" else words(label)
            raw_values: list[object] = []
            for row, values in source_rows:
                value = values[column]
                if is_broken_marker(value):
                    broken_locations.append(f"{get_column_letter(column)}{row}")
                elif meaningful(value):
                    raw_values.append(value)
            occurrence = {
                "identity": identity,
                "candidateKey": candidate_key,
                "label": label,
                "character": character,
                "receives": cell_text(rules[3][column]),
                "unit": explicit_unit(label),
                "rawValues": raw_values,
            }
            occurrences[identity].append(occurrence)
            attributes.append(
                {
                    "identity": identity,
                    "column": column,
                    "required": fold(requirement) == "obligatorio",
                    "replicable": yes(rules[4][column]),
                    "includeInTechnicalSheet": yes(rules[5][column]),
                    "roles": {
                        "ADMINISTRADOR": yes(rules[7][column]),
                        "COMPRAS": yes(rules[8][column]),
                        "VENTAS": yes(rules[9][column]),
                    },
                }
            )
        if incomplete_fields:
            diagnostics.add(
                "FIELD_METADATA_INCOMPLETE",
                "Hay campos etiquetados sin tipo o condición de obligatoriedad; se conservaron como texto/opcionales según la evidencia disponible.",
                sheet=sheet.title,
                count=len(incomplete_fields),
                details=incomplete_fields,
            )
        if broken_locations:
            diagnostics.add(
                "BROKEN_MARKER_IGNORED",
                "Se ignoraron marcadores de error de Excel en la plantilla.",
                sheet=sheet.title,
                count=len(broken_locations),
                details=broken_locations[:20],
            )

        sku_attribute = next(
            (item for item in attributes if item["identity"] == "codigo_articulo"), None
        )
        if sku_attribute is None:
            raise ValueError(f"{sheet.title}: no contiene Código de Articulo - CDR")
        products: list[dict[str, Any]] = []
        for row, cells in source_rows:
            raw_sku = cells[sku_attribute["column"]]
            if not meaningful(raw_sku):
                continue
            values = {
                item["identity"]: cells[item["column"]]
                for item in attributes
                if meaningful(cells[item["column"]])
            }
            if fold(raw_sku) in {"plano", "plano referencial"} and len(values) == 1:
                diagnostics.add("DRAWING_LABEL", "Rótulo de plano sin datos de producto.",
                                sheet=sheet.title, location=f"fila {row}")
                continue
            products.append({"excelRow": row, "rawValues": values})

        raw_templates.append(
            {
                "sheet": sheet.title,
                "slug": template_slug,
                "name": template_name,
                "variantKey": variant_key,
                "categoryNumber": base_number,
                "categorySlug": category["slug"],
                "categoryPath": category["categoryPath"],
                "application": category["application"],
                "headerRow": header_row,
                "attributes": attributes,
                "assets": assets,
                "products": products,
            }
        )

    candidate_identities: dict[str, list[str]] = defaultdict(list)
    for identity, entries in occurrences.items():
        candidate_identities[entries[0]["candidateKey"]].append(identity)
    identity_to_key: dict[str, str] = {}
    for identity, entries in occurrences.items():
        candidate = entries[0]["candidateKey"]
        if len(candidate_identities[candidate]) == 1:
            identity_to_key[identity] = candidate
        else:
            suffix = hashlib.sha1(identity.encode("utf-8")).hexdigest()[:6]
            identity_to_key[identity] = f"{candidate[:93]}_{suffix}"

    definitions: list[dict[str, Any]] = []
    definition_by_identity: dict[str, dict[str, Any]] = {}
    for identity, entries in occurrences.items():
        key = identity_to_key[identity]
        values = [value for entry in entries for value in entry["rawValues"] if meaningful(value)]
        numeric_declared = all(entry["character"].startswith("NUMERICO") for entry in entries)
        all_numeric = (schema_only or bool(values)) and all(parse_number(value) is not None for value in values)
        all_boolean = (
            key in {"ecommerce", "bloqueado_venta", "bloqueado_compra"}
            if schema_only else bool(values) and all(parse_boolean(value) is not None for value in values)
        )
        units = {entry["unit"] for entry in entries if entry["unit"]}
        unit = next(iter(units)) if len(units) == 1 and numeric_declared and all_numeric else None
        data_type = (
            "boolean"
            if all_boolean
            else "measurement"
            if unit
            else "number"
            if numeric_declared and all_numeric
            else "text"
        )
        definition = {
            "key": key,
            "label": entries[0]["label"],
            "dataType": data_type,
            "unit": unit,
            "sourceAuthority": source_authority(entries[0]["receives"], key),
        }
        definitions.append(definition)
        definition_by_identity[identity] = definition

    templates: list[dict[str, Any]] = []
    product_count = 0
    for raw_template in raw_templates:
        attributes = []
        for item in raw_template["attributes"]:
            definition = definition_by_identity[item["identity"]]
            roles = {
                role: {
                    "canView": visible,
                    "canEdit": visible and role != "VENTAS" and definition["sourceAuthority"] == "pim",
                    "canImport": visible and role != "VENTAS" and definition["sourceAuthority"] == "pim",
                    "canExport": visible,
                }
                for role, visible in item["roles"].items()
            }
            attributes.append(
                {
                    "key": definition["key"],
                    **({"sourceColumn": item["column"]} if schema_only else {}),
                    "required": item["required"],
                    "replicable": item["replicable"],
                    "searchable": True,
                    "includeInTechnicalSheet": item["includeInTechnicalSheet"],
                    "roles": roles,
                }
            )
        products = []
        for raw_product in raw_template["products"]:
            converted: dict[str, object] = {}
            for identity, value in raw_product["rawValues"].items():
                definition = definition_by_identity[identity]
                if definition["dataType"] in {"number", "measurement"}:
                    converted_value = parse_number(value)
                elif definition["dataType"] == "boolean":
                    converted_value = parse_boolean(value)
                else:
                    converted_value = cell_text(value)
                if converted_value is not None and meaningful(converted_value):
                    converted[definition["key"]] = converted_value
            sku = cell_text(converted.get("codigo_articulo"))
            provider = cell_text(converted.get("codigo_proveedor"))
            unified = cell_text(converted.get("codigo_unificador"))
            principal = cell_text(converted.get("categoria_principal"))
            second_level = cell_text(converted.get("categoria_segundo_nivel"))
            third_level = cell_text(converted.get("categoria_tercer_nivel"))
            application = cell_text(converted.get("tipo_aplicacion"))
            brand = cell_text(converted.get("marca"))
            if not sku or not unified:
                raise ValueError(
                    f"{raw_template['sheet']} fila {raw_product['excelRow']}: SKU/código unificador vacío"
                )
            products.append(
                {
                    "excelRow": raw_product["excelRow"],
                    "sku": sku,
                    "providerCode": provider,
                    "unifiedCode": unified,
                    "name": provider or f"{third_level} {sku}".strip(),
                    "categoryPrincipal": principal,
                    "categorySecondLevel": second_level,
                    "categoryThirdLevel": third_level,
                    "application": application,
                    "brand": brand,
                    "values": converted,
                }
            )
        product_count += len(products)
        templates.append(
            {
                key: value
                for key, value in raw_template.items()
                if key not in {"products", "attributes"}
            }
            | {"attributes": attributes, "products": products}
        )

    templates_by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for template in templates:
        templates_by_category[template["categorySlug"]].append(template)
    parent_slugs = {
        category["parentSlug"] for category in categories if category["parentSlug"] is not None
    }
    for category in categories:
        if category["slug"] in parent_slugs:
            category["defined"] = False
            continue
        variants = sorted(
            templates_by_category.get(category["slug"], []),
            key=lambda item: tuple(int(part) for part in item["variantKey"].split(".")),
        )
        category["defined"] = bool(variants)
        category["templateVariants"] = [
            {
                "variantKey": template["variantKey"],
                "templateSheet": template["sheet"],
                "slug": template["slug"],
                "name": template["name"],
            }
            for template in variants
        ]
    unmapped = [
        category
        for category in categories
        if category["slug"] not in parent_slugs and not category["defined"]
    ]
    if unmapped:
        diagnostics.add(
            "UNMAPPED_TAXONOMY_CATEGORIES",
            "La matriz contiene categorías sin plantilla de producto; se conservaron como categorías pendientes.",
            count=len(unmapped),
            details=[category["slug"] for category in unmapped[:20]],
        )

    product_skus = [product["sku"] for template in templates for product in template["products"]]
    duplicate_skus = sorted(sku for sku in set(product_skus) if product_skus.count(sku) > 1)
    if duplicate_skus:
        raise ValueError(f"SKU duplicados en las plantillas: {', '.join(duplicate_skus)}")

    unified_codes = {
        product["unifiedCode"] for template in templates for product in template["products"]
    }
    relations = {
        key: relation_rows(book[title], diagnostics) if not schema_only and title in book.sheetnames else []
        for key, title in (
            ("oem", "OEM"),
            ("homologs", "HOMOLOGOS"),
            ("applications", "APLICACIONES"),
            ("unifiedCodes", "CODIGO UNIFICADOR"),
        )
    }
    unknown_relation_codes = sorted(
        {
            cell_text(relation.get("codigo_unificador"))
            for relation_name in ("oem", "homologs", "applications")
            for relation in relations[relation_name]
            if cell_text(relation.get("codigo_unificador")) not in unified_codes
        }
    )
    if unknown_relation_codes:
        raise ValueError(
            "Relaciones con código unificador inexistente: " + ", ".join(unknown_relation_codes)
        )

    return {
        "version": 2,
        "source": {
            "fileName": source_path.name,
            "sha256": source_hash,
            "sheetCount": len(book.sheetnames),
            "templateCount": len(templates),
            "productCount": product_count,
            "diagnosticCount": len(diagnostics.items),
        },
        "diagnostics": diagnostics.items,
        "categories": categories,
        "definitions": sorted(definitions, key=lambda item: item["key"]),
        "templates": templates,
        "relations": relations,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path, nargs="?")
    parser.add_argument("--schema-only", action="store_true", help="Exclude examples and relations")
    args = parser.parse_args()
    source_path = args.input.expanduser().resolve()
    default_path = Path(__file__).resolve().parents[1] / "apps/api/src/database/client-template-manifest.json"
    output_path = args.output.expanduser().resolve() if args.output else default_path
    if args.schema_only and output_path == default_path:
        parser.error("--schema-only requires a separate output file outside the demo manifest")
    if output_path == source_path or output_path.suffix.lower() != ".json":
        parser.error("Choose a separate .json output file")
    manifest = build_manifest(source_path, schema_only=args.schema_only)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        f"generated {output_path}: {manifest['source']['templateCount']} templates, "
        f"{len(manifest['definitions'])} definitions, {manifest['source']['productCount']} products, "
        f"{manifest['source']['diagnosticCount']} diagnostics"
    )


if __name__ == "__main__":
    main()
