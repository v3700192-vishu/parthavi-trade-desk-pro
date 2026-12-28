# PARTHAVI COMMODITY AI

Separate Render app for MCX commodity research and directional analysis.

## Initial scope
- Gold, Silver, Crude Oil and Natural Gas futures, resolved from the current FYERS MCX Symbol Master (not hard-coded contracts).
- FYERS daily OAuth + 2FA login, quotes, history and market-data WebSocket.
- 5m, 15m, 30m and 1h technical analysis.
- Conservative BULLISH / BEARISH / MIXED / WAIT agreement.
- Probability remains unavailable until a genuine walk-forward backtest and calibration are complete.
- No order placement is implemented.

## Run
`npm install`
`npm run check`
`npm start`

## Render environment
- FYERS_APP_ID
- FYERS_SECRET_KEY
- FYERS_REDIRECT_URI = https://<service-host>/api/fyers/callback

Use only credentials for the dedicated FYERS API app. Do not commit secrets.

## API
- GET /api/health
- GET /api/status
- GET /api/universe
- GET /api/fyers/login
- GET /api/analyze/:id

This is an early research build. External macro/news feeds, commodity derivatives/OI confirmation, persistent backtest storage and calibrated probability are explicitly pending.