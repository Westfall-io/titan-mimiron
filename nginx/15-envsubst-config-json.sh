#!/bin/sh
# Substitute container env vars into config.json so the SPA picks them
# up at first fetch. Runs before nginx via the alpine entrypoint chain.
set -e

: "${TYR_TOKEN:=sysmlv2}"
: "${KEYCLOAK_ISSUER:=}"
: "${KEYCLOAK_CLIENT_ID:=}"
export TYR_TOKEN KEYCLOAK_ISSUER KEYCLOAK_CLIENT_ID

envsubst '${TYR_TOKEN} ${KEYCLOAK_ISSUER} ${KEYCLOAK_CLIENT_ID}' \
  < /usr/share/nginx/html/config.json.template \
  > /usr/share/nginx/html/config.json
