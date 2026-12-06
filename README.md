# Merkadito

Market project Instawards LATAM. MERKADO es la propuesta de pagos digitales para pequeños comercios: una aplicación web para crear cobros, compartir un enlace o QR y verificar pagos XLM en Stellar Testnet.

## Requisitos

- Node.js 20 o posterior.
- Conexión a Internet para consultar Stellar Horizon y Friendbot.

## Instalar e iniciar

```powershell
npm install
npm start
```

Abre [http://127.0.0.1:4173](http://127.0.0.1:4173). Para desarrollo con reinicio automático, usa `npm run dev`. Los datos se guardan en `data/merkado.json`; haz una copia de ese archivo antes de migrar o actualizar el servidor.

El servidor lee variables de entorno desde `.env` sin reemplazar variables ya definidas por el sistema. Usa `.env.example` como plantilla y no agregues secretos al repositorio.

## Primeros pasos

1. Registra el comercio con correo y contraseña de al menos 10 caracteres.
2. Ve a **Configuración** y pega la dirección pública Stellar Testnet del comercio.
3. Si la cuenta aún no tiene fondos, solicita XLM de prueba a Friendbot.
4. Crea una solicitud en XLM. MERKADO genera un memo único para identificarla.
5. Comparte el enlace o QR. El cliente envía el importe desde una wallet compatible con Stellar Testnet e incluye el memo indicado.
6. El cliente o el comercio puede verificar el pago. MERKADO consulta Horizon y comprueba destinatario, activo, importe y memo antes de marcarlo como verificado.

## Funciones incluidas

- Registro, inicio y cierre de sesión. Las contraseñas se derivan con `scrypt`; la sesión usa una cookie HttpOnly.
- Almacenamiento persistente de cuentas, direcciones y solicitudes, aislado por comercio.
- Panel de resumen, lista de solicitudes pendientes e historial.
- Enlaces públicos de pago y QR PNG generados por el servidor.
- Solicitud de XLM de prueba mediante Friendbot.
- Verificación en el servidor con Stellar Horizon Testnet. El cliente puede comprobar el pago y actualizar el historial del comercio.
- Validación de formularios y límite temporal de intentos de inicio de sesión.

## Pruebas

```powershell
npm test
```

La prueba de integración verifica registro, sesión, aislamiento de comercios, creación de cobros, enlace público y generación QR. La verificación de una transacción real debe probarse con dos wallets de Testnet y una cuenta con saldo.

## Alcance del MVP

- Solo Stellar Testnet y XLM nativo. Los fondos no tienen valor monetario.
- No incluye custodia de claves privadas, conversión a bolivianos, pagos Mainnet, integración bancaria ni activos emitidos.
- Las contraseñas se almacenan como hashes; los demás datos persisten en un archivo JSON local. Para producción con varios procesos o comercios, migra a PostgreSQL y agrega HTTPS, respaldos, observabilidad y políticas de despliegue.
- La verificación recorre hasta 1.000 transacciones recientes de la cuenta. Para comercios de mayor volumen debe añadirse un indexador o cursor persistente.

## Configuración del servidor

Se puede cambiar la dirección de escucha y el puerto con `HOST` y `PORT`. `DATA_FILE` cambia la ubicación del archivo de persistencia. El valor predeterminado de `HOST` es `127.0.0.1`, para que el servicio no se exponga a la red local sin configuración explícita.
