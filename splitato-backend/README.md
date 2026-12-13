# Upload
- `dotnet publish -c Release -r linux-x64 --self-contained`
- `rsync -avz ./Splitato/bin/Release/net10.0/linux-x64/publish/ root@<server>:/home/root/splitato/publish`
- `chmod +x /home/root/splitato/publish/Splitato`

# Config
The backend reads `config.json` (and writes `splitato.db` and `vapid.json`) from its working directory, see `resources/config.json`:
```json
{ "Env": { "Mode": "dev" }, "Domain": "localhost:4300", "Port": 5100, "IpAddress": "127.0.0.1" }
```

# Push notifications
VAPID keys are generated on first start and stored in `vapid.json` next to `config.json` (keep this file, it is git-ignored).
Optionally set `Vapid.Subject` (a `mailto:` address or https URL, required by Apple's push service), `Vapid.PublicKey` and `Vapid.PrivateKey` in `config.json`.
