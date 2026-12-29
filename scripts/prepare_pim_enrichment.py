"""Prepare per-template CSV inputs for the PIM import preview. Never writes to the database."""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date, time, timedelta
from pathlib import Path
from typing import Any
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import load_workbook

# The ordinary PIM CSV importer treats a single dash as an explicit clear operation.
EMPTY = {"", "-", "none"}
NUMBER = re.compile(r"[-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)")
TEMPERATURE = re.compile(r"-\s*\d+\s*[º°]C\.?(?:\s+HASTA\s+\d+\s*[º°]C\.?)?", re.I)
IDENTITY_KEYS = {"codigo_articulo", "codigo_proveedor", "codigo_unificador"}
CATEGORY_KEYS = ("categoria_principal", "categoria_segundo_nivel", "categoria_tercer_nivel")


def text(value: Any) -> str:
    return "" if value is None else str(value).replace("_x000D_", "").strip()


def normalize_path(path: list[str]) -> tuple[str, ...]:
    def fold(label: str) -> str:
        decomposed = unicodedata.normalize("NFKD", label)
        plain = "".join(c for c in decomposed if not unicodedata.combining(c))
        return " ".join(plain.split()).casefold()
    return tuple(map(fold, path))


def safe_value(cell: Any, kind: str) -> str:
    value = text(cell.value)
    if value.casefold() in EMPTY:
        return ""
    if cell.data_type == "e" or isinstance(cell.value, (date, time, timedelta)):
        raise ValueError("Error de Excel o formato de fecha y hora")
    if cell.data_type == "n" and re.search(r"E[+-][0#]+", cell.number_format or "", re.I):
        raise ValueError("Notación científica")
    if value[0] in "=+-@" and not NUMBER.fullmatch(value) and not TEMPERATURE.fullmatch(value):
        raise ValueError("Texto que podría interpretarse como fórmula")
    if kind in {"number", "measurement"}:
        if not NUMBER.fullmatch(value):
            raise ValueError("Revisar número y unidad")
        return value.replace(",", ".")
    return value


def prepare(book: Any, schema: dict, assignments: dict[str, str], expected: int) -> tuple[dict, dict]:
    if not any(d["code"] == "SCHEMA_ONLY" for d in schema["diagnostics"]):
        raise ValueError("Se requiere el manifiesto generado con --schema-only")
    definitions = {d["key"]: d for d in schema["definitions"]}
    templates = {t["variantKey"]: t for t in schema["templates"]}
    if len(templates) != len(schema["templates"]):
        raise ValueError("Números de variante ambiguos")
    bases = {t["categoryNumber"] for t in templates.values()}
    paths = defaultdict(list)
    for variant, template in templates.items():
        if len(template["categoryPath"]) == 3 and all(template["categoryPath"]):
            paths[normalize_path(template["categoryPath"])].append(variant)
    by_sku = defaultdict(list)
    issues = []
    pending_routes = []
    incomplete = []
    for variant, template in templates.items():
        sheet = book[template["sheet"]]
        columns = {a["key"]: a for a in template["attributes"]}
        if len(columns) != len(template["attributes"]):
            raise ValueError(f"{sheet.title}: clave de atributo duplicada")
        sku_index = columns["codigo_articulo"]["sourceColumn"] - 1
        group_index = columns["codigo_unificador"]["sourceColumn"] - 1
        route_indexes = [columns[key]["sourceColumn"] - 1 for key in CATEGORY_KEYS]
        allowed = {
            key: a for key, a in columns.items()
            if key not in IDENTITY_KEYS and definitions[key]["sourceAuthority"] == "pim"
            and a["roles"]["ADMINISTRADOR"]["canImport"]
        }
        start = template["headerRow"] + 1
        for number, row in enumerate(sheet.iter_rows(min_row=start), start):
            sku_cell = row[sku_index]
            sku = text(sku_cell.value)
            if sku.casefold() in EMPTY:
                continue
            group = text(row[group_index].value)
            if group.casefold() in EMPTY and sku.casefold() in {"plano", "plano referencial", "buje"}:
                continue
            source = {"hoja": sheet.title, "fila": number, "sku": sku}
            try:
                safe_value(sku_cell, "text")
            except ValueError as exc:
                issues.append({**source, "motivo": str(exc)})
                continue
            values = {}
            missing = []
            for key, attribute in allowed.items():
                cell = row[attribute["sourceColumn"] - 1]
                try:
                    value = safe_value(cell, definitions[key]["dataType"])
                except ValueError as exc:
                    issues.append({**source, "campo": key, "motivo": str(exc)})
                    continue
                if value:
                    values[key] = value
                elif attribute["required"]:
                    missing.append(key)
            route = [text(row[index].value) for index in route_indexes]
            by_sku[sku.casefold()].append((variant, source, values, group, allowed, missing, route))

    # Never pick the first of two templates. Require one exact SKU and an explicit variant.
    selected = []
    for entries in by_sku.values():
        for variant, source, values, group, allowed, missing, route in entries:
            confirmed = assignments.get(source["sku"])
            eligible = [entry for entry in entries if entry[0] == confirmed]
            if (len(entries) > 1 or confirmed) and (
                confirmed != variant or len(eligible) != 1
                or any(entry[1]["sku"] != source["sku"] for entry in entries)
            ):
                issues.append({**source, "motivo": "Asignación a otra plantilla o SKU ambiguo"})
                continue
            matches = paths.get(normalize_path(route), [])
            if not confirmed and matches != [variant]:
                pending_routes.append({**source, "ruta": route, "candidatas": matches})
                continue
            if missing:
                incomplete.append({**source, "campos": missing})
            selected.append((variant, source, values, group, allowed))

    # A replicable attribute can affect multiple articles during confirmation.
    shared = defaultdict(set)
    for _, _, values, group, allowed in selected:
        for key, value in values.items():
            if allowed[key]["replicable"]:
                shared[(group.casefold(), key)].add(value)
    files = defaultdict(list)
    origins = defaultdict(list)
    for variant, source, values, group, allowed in selected:
        for key in list(values):
            if not allowed[key]["replicable"]:
                continue
            if group.casefold() in EMPTY or group.upper().startswith("REVISAR ") or len(shared[(group.casefold(), key)]) > 1:
                issues.append({**source, "campo": key, "motivo": "Revisar unificador o valores compartidos"})
                del values[key]
        if not values:
            issues.append({**source, "motivo": "Sin datos complementarios utilizables"})
            continue
        files[variant].append({"sku": source["sku"], **values})
        origins[variant].append(source["fila"])

    report = {
        "origen": schema["source"],
        "plantillasBase": len(bases),
        "variantesAdicionales": len(templates) - len(bases),
        "meta": expected,
        "faltan": max(0, expected - len(bases)),
        "skuDistintos": len(by_sku),
        "skuParaValidar": sum(map(len, files.values())),
        "valoresParaValidar": sum(len(row) - 1 for rows in files.values() for row in rows),
        "plantillas": [
            {"hoja": t["sheet"], "variante": v, "categoria": t["categorySlug"],
             "filasExcel": origins[v], "registros": len(files.get(v, []))}
            for v, t in templates.items()
        ],
        "apartados": issues,
        "rutasPorRevisar": pending_routes,
        "obligatoriosSinDato": incomplete,
    }
    return dict(files), report


def export_zip(files: dict, report: dict, output: Path) -> None:
    with ZipFile(output, "x", compression=ZIP_DEFLATED) as archive:
        for variant, rows in files.items():
            if not re.fullmatch(r"\d+(?:\.\d+)?", variant):
                raise ValueError("Número de plantilla inválido")
            fields = list(dict.fromkeys(key for row in rows for key in row))
            csv_text = io.StringIO(newline="")
            writer = csv.DictWriter(csv_text, fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)
            data = csv_text.getvalue().encode("utf-8-sig")
            if len(data) > 2_000_000 or len(rows) > 10_000:
                raise ValueError(f"Plantilla {variant} supera el máximo por lote")
            archive.writestr(f"plantilla-{variant}.csv", data)
        archive.writestr("revision.json", json.dumps(report, ensure_ascii=False, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("schema", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--assignments", type=Path, help="Confirmed JSON mapping from exact SKU to variant (strings)")
    parser.add_argument("--expected", type=int, required=True, help="Expected count of base templates")
    args = parser.parse_args()
    schema = json.loads(args.schema.read_text(encoding="utf-8"))
    if hashlib.sha256(args.workbook.read_bytes()).hexdigest() != schema["source"]["sha256"]:
        parser.error("El Excel no corresponde al manifiesto. Regenera la estructura.")
    assignments = json.loads(args.assignments.read_text(encoding="utf-8")) if args.assignments else {}
    if not isinstance(assignments, dict) or not all(isinstance(v, str) and v for v in assignments.values()):
        parser.error("La asignación debe indicar la variante como texto para cada SKU")
    if args.expected < 1 or args.output.suffix.lower() != ".zip" or args.output.exists():
        parser.error("Indica una meta positiva y un ZIP nuevo")
    book = load_workbook(args.workbook, read_only=True, data_only=True)
    try:
        files, report = prepare(book, schema, assignments, args.expected)
    finally:
        book.close()
    export_zip(files, report, args.output)
    print(f"{len(files)} CSV, {report['skuParaValidar']} SKU y {report['valoresParaValidar']} valores para validar")


if __name__ == "__main__":
    main()
