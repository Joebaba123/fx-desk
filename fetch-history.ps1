# Downloads ~2 years of hourly candles from Yahoo Finance and merges them into history/<PAIR>.json.
# Runs locally (Windows PowerShell 5.1) and in GitHub Actions (pwsh). Existing history is kept and extended,
# so the files grow beyond Yahoo's 730-day window over time.
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$dir = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'history'
New-Item -ItemType Directory -Force $dir | Out-Null
$pairs = [ordered]@{ EURUSD = @('EURUSD=X', 5); GBPUSD = @('GBPUSD=X', 5); USDJPY = @('USDJPY=X', 3); NZDUSD = @('NZDUSD=X', 5) }

foreach ($k in $pairs.Keys) {
  $sym, $dg = $pairs[$k]
  $url = "https://query1.finance.yahoo.com/v8/finance/chart/$([uri]::EscapeDataString($sym))?interval=60m&range=730d"
  $raw = (Invoke-WebRequest -Uri $url -UseBasicParsing -UserAgent 'Mozilla/5.0' -TimeoutSec 60).Content
  $res = (ConvertFrom-Json $raw).chart.result[0]
  $q = $res.indicators.quote[0]
  $bars = @{}
  $file = Join-Path $dir "$k.json"
  if (Test-Path $file) {
    $old = Get-Content $file -Raw | ConvertFrom-Json
    for ($i = 0; $i -lt $old.t.Count; $i++) { $bars[[long]$old.t[$i]] = @($old.o[$i], $old.h[$i], $old.l[$i], $old.c[$i]) }
  }
  $added = 0
  for ($i = 0; $i -lt $res.timestamp.Count; $i++) {
    $o = $q.open[$i]; $h = $q.high[$i]; $l = $q.low[$i]; $c = $q.close[$i]
    if ($null -eq $o -or $null -eq $h -or $null -eq $l -or $null -eq $c) { continue }
    $t = [long]$res.timestamp[$i]
    # Keep only whole-hour candles (Yahoo adds a partial "live" candle at the end).
    if ($t % 3600 -ne 0) { continue }
    if (-not $bars.ContainsKey($t)) { $added++ }
    $bars[$t] = @([math]::Round([double]$o, $dg), [math]::Round([double]$h, $dg), [math]::Round([double]$l, $dg), [math]::Round([double]$c, $dg))
  }
  $keys = $bars.Keys | Sort-Object
  $sb = New-Object Text.StringBuilder
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $cols = @('o', 'h', 'l', 'c')
  [void]$sb.Append('{"pair":"' + $k + '","source":"Yahoo Finance ' + $sym + '","fetched":"' + (Get-Date).ToUniversalTime().ToString('o') + '","t":[')
  [void]$sb.Append((($keys | ForEach-Object { $_.ToString($inv) }) -join ','))
  [void]$sb.Append(']')
  for ($ci = 0; $ci -lt 4; $ci++) {
    [void]$sb.Append(',"' + $cols[$ci] + '":[')
    [void]$sb.Append((($keys | ForEach-Object { ([double]$bars[$_][$ci]).ToString($inv) }) -join ','))
    [void]$sb.Append(']')
  }
  [void]$sb.Append('}')
  [IO.File]::WriteAllText($file, $sb.ToString(), (New-Object Text.UTF8Encoding $false))
  Write-Host "$k : $($keys.Count) hourly candles ($added new) from $sym"
}
