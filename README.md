# SAP Error/Dump Solver

This local tool accepts SAP error, dump, trace, log details, and screenshots. It calls the Gemini API with Google Search grounding and returns an evidence-backed solution plus a SAP4ME case draft when the evidence is not strong enough.

## Run

Double-click `start.bat`, paste your Google AI Studio API key when prompted, then open:

```text
http://localhost:5173
```

Manual PowerShell startup:

```powershell
cd "C:\Users\54211\Documents\Codex\2026-05-28\google-ai-api-sap-error-dump"
$env:GEMINI_API_KEY="your Google AI Studio API key"
npm.cmd start
```

Open:

```text
http://localhost:5173
```

Optional environment variables:

```powershell
$env:GEMINI_MODEL="gemini-2.5-flash-lite"
$env:PORT="5173"
$env:GEMINI_API_BASE_URL="https://generativelanguage.googleapis.com"
$env:GEMINI_TIMEOUT_MS="120000"
```

## Accuracy Validation

The AI is responsible for understanding the issue, searching, and summarizing. A separate server-side validation module classifies grounded sources and applies weights:

| Source | Weight |
| --- | ---: |
| SAP Note | 10 |
| Official SAP KBA | 10 |
| Official SAP Documentation | 9 |
| SAP Community accepted answer | 8 |
| Ordinary or verified blog | 3 |

The UI shows a verdict:

- `usable_with_change_control`: official SAP evidence supports the answer
- `review_required`: useful evidence exists, but manual review is required
- `case_required`: evidence is not strong enough; create a SAP4ME case

## Image Recognition

The input panel supports SAP GUI, ST22, Fiori, HANA Cockpit, and log screenshots.

Limits:

- Up to 4 images
- PNG, JPEG, or WebP
- Each image must be under 4 MB

Images are sent directly to Gemini as multimodal input. The prompt instructs Gemini to first transcribe visible SAP error fields, then combine that evidence with typed text before searching. If the screenshot is blurry or incomplete, the missing fields are listed in `further_analysis`.

If your chosen model rejects images with Google Search grounding, try:

```powershell
$env:GEMINI_MODEL="gemini-2.5-flash-lite"
npm.cmd start
```

## SAP4ME Ticket Flow

The app generates a SAP4ME case subject, component, priority suggestion, and full English description. It can copy the draft and open the official SAP4ME support entry.

For security, this tool does not accept, store, or submit S-user passwords. Log in directly on SAP4ME with your official SSO/MFA flow.

## `fetch failed` Troubleshooting

If the page returns `fetch failed`, the local Node service cannot reach Google Gemini API.

Check that the key is set in the same PowerShell window:

```powershell
echo $env:GEMINI_API_KEY
```

Check connectivity:

```powershell
Invoke-WebRequest "https://generativelanguage.googleapis.com"
```

If you use Clash, V2Ray, a company PAC file, or browser-only proxy, switch to TUN/global mode. Node backend requests do not always use browser proxy settings.
# sap-error-dump-solver
