# FX desk background helper.
#  - Downloads the ForexFactory weekly calendar into calendar.js every 15 minutes
#    (the feed is rate-limited, so never faster).
#  - Shows a Windows notification 30 and 5 minutes before every high-impact
#    USD, EUR or GBP release, even when the browser is closed.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $dir 'calendar.js'
$url = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'
$watch = @('USD', 'EUR', 'GBP')
$leads = @(30, 5)

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Information
$tray.Text = 'FX desk news alerts'
$tray.Visible = $true

function Send-Alert($title, $text) {
  $tray.ShowBalloonTip(15000, $title, $text, [System.Windows.Forms.ToolTipIcon]::Warning)
  [System.Media.SystemSounds]::Exclamation.Play()
  Write-Host ("{0:HH:mm} ALERT  {1} - {2}" -f (Get-Date), $title, $text)
}

$events = @()
if (Test-Path $out) {
  $raw = Get-Content $out -Raw -Encoding UTF8
  if ($raw -match '(?s)window\.FF_CAL = (\[.*?\]);') { try { $events = @(ConvertFrom-Json $Matches[1]) } catch {} }
}
$sent = @{}
$nextFetch = Get-Date

Start-Process (Join-Path $dir 'index.html')
Write-Host 'FX desk helper running. Leave this window open; close it to stop news alerts.'
Send-Alert 'FX desk running' 'You will get a notification 30 and 5 minutes before high-impact USD, EUR and GBP news.'

try {
  while ($true) {
    if ((Get-Date) -ge $nextFetch) {
      $nextFetch = (Get-Date).AddSeconds(900)
      try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -UserAgent 'Mozilla/5.0 (fx-desk)' -TimeoutSec 30
        $body = $r.Content
        if ($body.TrimStart().StartsWith('[')) {
          $stamp = (Get-Date).ToUniversalTime().ToString('o')
          $js = "window.FF_CAL = $body;`nwindow.FF_CAL_FETCHED = '$stamp';`n"
          [IO.File]::WriteAllText($out, $js, (New-Object Text.UTF8Encoding $false))
          $events = @(ConvertFrom-Json $body)
          Write-Host ("{0:HH:mm} calendar updated ({1} events)" -f (Get-Date), $events.Count)
        } else {
          Write-Host 'Unexpected response; keeping the previous calendar.'
        }
      } catch {
        $resp = $_.Exception.Response
        if ($resp -and [int]$resp.StatusCode -eq 429) {
          $ra = $resp.Headers['Retry-After']
          if ($ra) { $nextFetch = (Get-Date).AddSeconds([int]$ra + 30) }
          Write-Host 'Rate limited by ForexFactory; will retry later.'
        } else {
          Write-Host "Fetch failed: $($_.Exception.Message)"
        }
      }
    }

    $now = [DateTimeOffset]::Now
    foreach ($e in $events) {
      if ($e.impact -ne 'High' -or $watch -notcontains $e.country) { continue }
      try { $t = [DateTimeOffset]::Parse($e.date) } catch { continue }
      $mins = ($t - $now).TotalMinutes
      foreach ($lead in $leads) {
        $key = "$($e.date)|$($e.country)|$($e.title)|$lead"
        if ($mins -le $lead -and $mins -gt ($lead - 3) -and -not $sent.ContainsKey($key)) {
          $sent[$key] = $true
          $local = $t.LocalDateTime.ToString('HH:mm')
          Send-Alert "High-impact news in $lead min" "$($e.country) $($e.title) at $local. Spreads widen: avoid opening trades in $($e.country) pairs$(if ($e.country -eq 'USD') {' and gold'})."
        }
      }
    }
    Start-Sleep -Seconds 60
  }
} finally {
  $tray.Visible = $false
  $tray.Dispose()
}
