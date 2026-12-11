#!/usr/bin/env bash

set -euo pipefail

BASE_URL="${AX_QAS_BASE_URL:-https://pim-qas.casadelruliman.com}"
API_URL="${BASE_URL%/}/api/v1"
SYNC_URL="$API_URL/productos/sincronizar"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
EXAMPLE_FILE="$SCRIPT_DIR/../docs/integrations/ax/CDR_PIM_AX_v1.2_ejemplo_lote.json"
SISMETIC_EXAMPLE_FILE="$SCRIPT_DIR/../docs/integrations/ax/CDR_PIM_AX_sismetic_ejemplo_lote.json"
MAX_PRODUCTS=1000
MAX_BODY_BYTES=$((5 * 1024 * 1024))

if [[ "$BASE_URL" != https://* ]]; then
  echo "ERROR: AX_QAS_BASE_URL debe usar HTTPS." >&2
  exit 2
fi

for command in curl jq; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "ERROR: falta el comando requerido: $command" >&2
    exit 2
  fi
done

for example in "$EXAMPLE_FILE" "$SISMETIC_EXAMPLE_FILE"; do
  if [[ ! -r "$example" ]]; then
    echo "ERROR: no se encuentra el lote de ejemplo en $example." >&2
    exit 2
  fi
done

if [[ ! -r /dev/tty ]]; then
  echo "ERROR: se requiere una terminal para leer el token sin mostrarlo." >&2
  exit 2
fi

printf 'Token AX de QAS (no se mostrará ni guardará): ' >/dev/tty
IFS= read -r -s AX_QAS_TOKEN </dev/tty
printf '\n' >/dev/tty

if [[ ! "$AX_QAS_TOKEN" =~ ^[0-9a-f]{64}$ ]]; then
  AX_QAS_TOKEN=''
  echo "ERROR: el token debe contener exactamente 64 caracteres hexadecimales en minúscula." >&2
  exit 2
fi

TEST_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cdr-ax-qas.XXXXXX")"

cleanup() {
  AX_QAS_TOKEN=''
  find "$TEST_DIR" -type f -delete 2>/dev/null || true
  rmdir "$TEST_DIR" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

PASSED=0

assert_status() {
  local name="$1"
  local expected="$2"
  local actual="$3"

  if [[ "$actual" != "$expected" ]]; then
    echo "FALLO $name: HTTP $actual, esperado $expected" >&2
    jq -c 'if has("error") then .error else . end' "$TEST_DIR/$name.body" 2>/dev/null || true
    exit 1
  fi

  PASSED=$((PASSED + 1))
  printf 'OK  %-22s HTTP %s\n' "$name" "$actual"
}

request() {
  local name="$1"
  local method="$2"
  local url="$3"
  local authentication="$4"
  local payload="${5:-}"
  local args=(
    --silent
    --show-error
    --max-time 30
    --request "$method"
    --dump-header "$TEST_DIR/$name.headers"
    --output "$TEST_DIR/$name.body"
    --write-out '%{http_code}'
    --header 'Accept: application/json'
  )

  if [[ "$authentication" == 'yes' ]]; then
    args+=(--header "Authorization: Bearer $AX_QAS_TOKEN")
  fi
  if [[ -n "$payload" ]]; then
    printf '%s' "$payload" >"$TEST_DIR/$name.request"
    args+=(--header 'Content-Type: application/json' --data-binary "@$TEST_DIR/$name.request")
  fi

  curl "${args[@]}" "$url"
}

assert_validation_issue() {
  local name="$1"
  local payload="$2"
  local field_path="$3"
  local status
  status="$(request "$name" POST "$SYNC_URL" yes "$payload")"
  assert_status "$name" 400 "$status"
  jq -e --arg field "$field_path" \
    '.error.code == "VALIDATION_FAILED" and any(.error.details.issues[]; .path == $field)' \
    "$TEST_DIR/$name.body" >/dev/null
}

echo "Validando receptor AX en $BASE_URL"
echo "La prueba creará tres lotes identificables en el buzón de QAS, uno con $MAX_PRODUCTS artículos ficticios."

HEALTH_CODE="$(request health GET "$API_URL/health/ready" no)"
assert_status health 200 "$HEALTH_CODE"
jq -e '.status == "up" and any(.checks[]; .name == "database" and .status == "up")' \
  "$TEST_DIR/health.body" >/dev/null

AUTH_CHECK_ID="AX-AUTH-CHECK-$(date -u +%Y%m%d%H%M%S)-$$"
AUTH_CODE="$(request auth_check GET "$API_URL/productos/sincronizaciones/$AUTH_CHECK_ID" yes)"
assert_status auth_check 404 "$AUTH_CODE"
jq -e '.error.code == "NOT_FOUND" and .error.message == "AX inbound batch not found"' \
  "$TEST_DIR/auth_check.body" >/dev/null
grep -qi '^x-cdr-ax-inbound: true' "$TEST_DIR/auth_check.headers"

BATCH_ID="AX-QAS-SMOKE-$(date -u +%Y%m%d%H%M%S)-$$"
SENT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
SMALL_PAYLOAD="$(jq -c \
  --arg idLote "$BATCH_ID" \
  --arg fechaEnvio "$SENT_AT" \
  '.idLote = $idLote | .fechaEnvio = $fechaEnvio | .productos[].fechaModificacion = $fechaEnvio | del(.productos[].codigoLinea)' \
  "$EXAMPLE_FILE")"
VALID_PAYLOAD="$(jq -c --argjson count "$MAX_PRODUCTS" '
  .idLote as $batchId | .productos[0] as $product | .productos = [
    range($count) as $index | $product
    | .codigoArticulo = "\($batchId)-\($index + 1)"
    | .codigoProveedor = "PRV-QAS-SMOKE"
    | .codigoUnificador = "\($batchId)-UNI-\($index + 1)"
    | .marca = "QAS SMOKE"
    | .descripcion = "Artículo ficticio para validación de lotes AX"
    | .ecommerce = false | .bloqueadoVenta = true | .bloqueadoCompra = true
    | .especificacionTecnica = ("X" * 700)
  ]
' <<<"$SMALL_PAYLOAD")"
VALID_COUNT="$(jq -r '.productos | length' <<<"$VALID_PAYLOAD")"
VALID_BYTES="$(printf '%s' "$VALID_PAYLOAD" | wc -c)"
if (( VALID_COUNT != MAX_PRODUCTS || VALID_BYTES <= 512 * 1024 || VALID_BYTES > MAX_BODY_BYTES )); then
  echo "ERROR: el lote de prueba debe tener $MAX_PRODUCTS productos y superar 512 KiB sin exceder $MAX_BODY_BYTES bytes." >&2
  exit 2
fi

VALID_CODE="$(request valid_v12 POST "$SYNC_URL" yes "$VALID_PAYLOAD")"
assert_status valid_v12 202 "$VALID_CODE"
jq -e --arg id "$BATCH_ID" --argjson count "$VALID_COUNT" \
  '.idLote == $id and .estado == "RECIBIDO" and .registrosRecibidos == $count' \
  "$TEST_DIR/valid_v12.body" >/dev/null
FIRST_RECEIVED_AT="$(jq -r '.fechaRecepcion' "$TEST_DIR/valid_v12.body")"

STATUS_CODE="$(request status GET "$API_URL/productos/sincronizaciones/$BATCH_ID" yes)"
assert_status status 200 "$STATUS_CODE"
jq -e --arg id "$BATCH_ID" --argjson count "$VALID_COUNT" \
  '.idLote == $id and .estado == "RECIBIDO" and .registrosRecibidos == $count and (.requestHash | test("^sha256:[0-9a-f]{64}$"))' \
  "$TEST_DIR/status.body" >/dev/null

RETRY_CODE="$(request retry POST "$SYNC_URL" yes "$VALID_PAYLOAD")"
assert_status retry 202 "$RETRY_CODE"
RETRY_RECEIVED_AT="$(jq -r '.fechaRecepcion' "$TEST_DIR/retry.body")"
if [[ "$RETRY_RECEIVED_AT" != "$FIRST_RECEIVED_AT" ]]; then
  echo "FALLO retry: el recibo cambió; el reenvío pudo duplicarse." >&2
  exit 1
fi

CONFLICT_PAYLOAD="$(jq -c '.productos[0].ecommerce |= not' <<<"$VALID_PAYLOAD")"
CONFLICT_CODE="$(request conflict POST "$SYNC_URL" yes "$CONFLICT_PAYLOAD")"
assert_status conflict 409 "$CONFLICT_CODE"
jq -e '.error.code == "CONFLICT"' "$TEST_DIR/conflict.body" >/dev/null

NO_TOKEN_CODE="$(request no_token POST "$SYNC_URL" no "$SMALL_PAYLOAD")"
assert_status no_token 401 "$NO_TOKEN_CODE"
jq -e '.error.code == "UNAUTHORIZED"' "$TEST_DIR/no_token.body" >/dev/null

LEGACY_PAYLOAD="$(jq -c '.idLote += "-V11" | .productos |= [.[0] | {
  codigoArticulo, codigoProveedor, codigoUnificador, codigoLinea: "RODAMIENTOS",
  tipoAplicacion, marca, fechaModificacion
}]' <<<"$SMALL_PAYLOAD")"
LEGACY_CODE="$(request valid_v11 POST "$SYNC_URL" yes "$LEGACY_PAYLOAD")"
assert_status valid_v11 202 "$LEGACY_CODE"
jq -e --arg id "$BATCH_ID-V11" \
  '.idLote == $id and .estado == "RECIBIDO" and .registrosRecibidos == 1' \
  "$TEST_DIR/valid_v11.body" >/dev/null

SISMETIC_PAYLOAD="$(jq -c --arg article "$BATCH_ID-SISMETIC" \
  '.productos[0].codigoArticulo = $article' "$SISMETIC_EXAMPLE_FILE")"
SISMETIC_COUNT="$(jq -r '.productos | length' <<<"$SISMETIC_PAYLOAD")"
SISMETIC_CODE="$(request valid_sismetic POST "$SYNC_URL" yes "$SISMETIC_PAYLOAD")"
assert_status valid_sismetic 202 "$SISMETIC_CODE"
jq -e --argjson count "$SISMETIC_COUNT" \
  '(.idLote | test("^AX-AUTO-[0-9a-f]{64}$")) and .estado == "RECIBIDO" and .registrosRecibidos == $count' \
  "$TEST_DIR/valid_sismetic.body" >/dev/null
SISMETIC_BATCH_ID="$(jq -r '.idLote' "$TEST_DIR/valid_sismetic.body")"
SISMETIC_RECEIVED_AT="$(jq -r '.fechaRecepcion' "$TEST_DIR/valid_sismetic.body")"

SISMETIC_RETRY_CODE="$(request retry_sismetic POST "$SYNC_URL" yes "$SISMETIC_PAYLOAD")"
assert_status retry_sismetic 202 "$SISMETIC_RETRY_CODE"
jq -e --arg id "$SISMETIC_BATCH_ID" --arg received "$SISMETIC_RECEIVED_AT" \
  '.idLote == $id and .fechaRecepcion == $received' "$TEST_DIR/retry_sismetic.body" >/dev/null

SISMETIC_STATUS_CODE="$(request status_sismetic GET "$API_URL/productos/sincronizaciones/$SISMETIC_BATCH_ID" yes)"
assert_status status_sismetic 200 "$SISMETIC_STATUS_CODE"
jq -e --arg id "$SISMETIC_BATCH_ID" --argjson count "$SISMETIC_COUNT" \
  '.idLote == $id and .estado == "RECIBIDO" and .registrosRecibidos == $count and .fechaEnvio == "2026-09-07T14:30:00.000Z" and .requestHash == ("sha256:" + ($id | sub("^AX-AUTO-"; "")))' \
  "$TEST_DIR/status_sismetic.body" >/dev/null

assert_validation_issue invalid_code \
  "$(jq -c '.idLote += "-INVALID" | .productos[0].codigoArticulo = 123' <<<"$SMALL_PAYLOAD")" \
  productos.0.codigoArticulo
assert_validation_issue invalid_flag \
  "$(jq -c '.idLote += "-FLAG" | .productos[0].ecommerce = "SI"' <<<"$SMALL_PAYLOAD")" \
  productos.0.ecommerce
assert_validation_issue invalid_date \
  "$(jq -c '.idLote += "-DATE" | .productos[0].fechaModificacion |= sub("Z$"; "")' <<<"$SMALL_PAYLOAD")" \
  productos.0.fechaModificacion
assert_validation_issue sismetic_missing_date \
  "$(jq -c 'del(.productos[0].fechaModificacion)' <<<"$SISMETIC_PAYLOAD")" \
  productos.0.fechaModificacion
assert_validation_issue duplicate_product \
  "$(jq -c '.idLote += "-DUPLICATE" | .productos[1].codigoArticulo = .productos[0].codigoArticulo' <<<"$SMALL_PAYLOAD")" \
  productos.1.codigoArticulo
assert_validation_issue too_many_products \
  "$(jq -c --argjson count "$((MAX_PRODUCTS + 1))" '.idLote += "-COUNT" | .productos[0] as $product | .productos = [range($count) | ("000" + tostring) as $code | $product | .codigoArticulo = $code]' <<<"$SMALL_PAYLOAD")" \
  productos

OVERSIZED_PAYLOAD="$(jq -c --argjson bytes "$MAX_BODY_BYTES" '.idLote += "-LARGE" | .sistemaOrigen = ("X" * $bytes)' <<<"$SMALL_PAYLOAD")"
OVERSIZED_CODE="$(request oversized POST "$SYNC_URL" yes "$OVERSIZED_PAYLOAD")"
assert_status oversized 413 "$OVERSIZED_CODE"
jq -e --argjson bytes "$MAX_BODY_BYTES" '.error.code == "PAYLOAD_TOO_LARGE" and .error.details.limitBytes == $bytes and (.error.correlationId | length > 0)' \
  "$TEST_DIR/oversized.body" >/dev/null

echo
echo "Resultado: $PASSED comprobaciones HTTP superadas."
echo "Lotes QAS v1.2 y v1.1: $BATCH_ID, $BATCH_ID-V11"
echo "Lote QAS Sismetic: $SISMETIC_BATCH_ID"
echo "Estado: RECIBIDO; consulta, idempotencia, conflicto y seguridad validados."
echo "No se probó 429 automáticamente para no afectar a otros usuarios de QAS."
