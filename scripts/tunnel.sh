#!/bin/sh
# Túnel de desarrollo: deja que n8n (servidor Oracle) llame a las rutas internas de esta app local.
# https://n8n.juanjota.eu/api/internal/*  ->  servidor 127.0.0.1:13000  ->  este Mac 127.0.0.1:3000
# Mantener abierto mientras se prueban avisos. Ctrl+C para cerrarlo.
echo "Túnel abierto: n8n -> http://localhost:3000 (Ctrl+C para cerrar)"
exec ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -R 127.0.0.1:13000:127.0.0.1:3000 ubuntu@129.151.232.204
