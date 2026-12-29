import csv
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZipFile

from scripts.prepare_pim_enrichment import CATEGORY_KEYS, export_zip, prepare


class Sheet:
    def __init__(self, title, rows):
        self.title = title
        self.rows = rows

    def iter_rows(self, min_row):
        assert min_row == 12
        for values in self.rows:
            route = ["Área", "Técnica", self.title]
            yield [SimpleNamespace(value=v, data_type="s") for v in [*values, *route]]


def schema():
    fields = ["codigo_articulo", "codigo_unificador", "marca", "peso_kg", "material", "privado", *CATEGORY_KEYS]
    return {
        "diagnostics": [{"code": "SCHEMA_ONLY"}],
        "source": {"fileName": "PIM.xlsx"},
        "definitions": [
            {"key": key, "dataType": "number" if key == "peso_kg" else "text",
             "sourceAuthority": "erp" if key in ("marca", *CATEGORY_KEYS) else "pim"}
            for key in fields
        ],
        "templates": [
            {"sheet": variant, "variantKey": variant, "categoryNumber": "42",
             "categorySlug": "aditivo", "categoryPath": ["AREA", "tecnica", variant],
             "headerRow": 11, "attributes": [
                 {"key": key, "sourceColumn": index, "required": key == "peso_kg",
                  "replicable": key == "material",
                  "roles": {"ADMINISTRADOR": {"canImport": key != "privado"}}}
                 for index, key in enumerate(fields, 1)
             ]}
            for variant in ("42", "42.1")
        ],
    }


class EnrichmentTest(unittest.TestCase):
    def test_holds_ambiguous_routes_unless_resolved_and_allows_negative_temperatures(self):
        book = {
            "42": Sheet("42", [["0001", "G", "AX", "", "-30 °C", None]]),
            "42.1": Sheet("42.1", []),
        }
        manifest = schema()
        manifest["templates"][1]["categoryPath"] = manifest["templates"][0]["categoryPath"]
        files, report = prepare(book, manifest, {}, 1)
        self.assertFalse(files)
        self.assertEqual(report["rutasPorRevisar"][0]["candidatas"], ["42", "42.1"])
        files, report = prepare(book, manifest, {"0001": "42"}, 1)
        self.assertEqual(files["42"], [{"sku": "0001", "material": "-30 °C"}])
        self.assertEqual(report["obligatoriosSinDato"][0]["campos"], ["peso_kg"])

    def test_excludes_erp_and_clear_markers_and_requires_explicit_assignment(self):
        book = {
            "42": Sheet("42", [
                ["0001", "G", "AX", "1,5", "-", "interno"],
                ["0020", "H", "AX", "4", "plástico", "interno"],
                ["PLANO REFERENCIAL", None, None, None, None, None],
            ]),
            "42.1": Sheet("42.1", [["0001", "G", "AX", "8", "otro", None]]),
        }
        files, _ = prepare(book, schema(), {}, 8)
        self.assertEqual(files, {"42": [{"sku": "0020", "peso_kg": "4", "material": "plástico"}]})
        files, report = prepare(book, schema(), {"0001": "42"}, 8)
        self.assertEqual(report["faltan"], 7)
        self.assertEqual(report["variantesAdicionales"], 1)
        self.assertEqual(report["skuParaValidar"], 2)
        self.assertEqual(files["42"][0], {"sku": "0001", "peso_kg": "1.5"})
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "datos.zip"
            export_zip(files, report, output)
            with ZipFile(output) as archive:
                csv_text = archive.read("plantilla-42.csv").decode("utf-8-sig")
                rows = list(csv.DictReader(io.StringIO(csv_text)))
                self.assertEqual(rows[0]["sku"], "0001")
                self.assertEqual(rows[0]["material"], "")
                self.assertEqual(json.loads(archive.read("revision.json")), report)
            with self.assertRaises(FileExistsError):
                export_zip(files, report, output)

    def test_conflicts_and_unusable_numbers_are_held_for_review(self):
        book = {
            "42": Sheet("42", [
                ["A", "G", "AX", 0, "metal", None],
                ["B", "G", "AX", "sin dato", "plástico", None],
                ["C", "H", "AX", "2", "=SUM(1,2)", None],
            ]),
            "42.1": Sheet("42.1", []),
        }
        files, report = prepare(book, schema(), {}, 1)
        self.assertEqual(files["42"], [{"sku": "A", "peso_kg": "0"}, {"sku": "C", "peso_kg": "2"}])
        self.assertEqual(report["skuDistintos"], 3)
        self.assertEqual(report["valoresParaValidar"], 2)
        self.assertEqual(len(report["apartados"]), 5)
