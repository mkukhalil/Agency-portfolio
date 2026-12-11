<#
  End-to-end test of run-daily.ps1 with a fake Claude. Tests the committed code (HEAD).

  Creates a throwaway git worktree whose branch pushes to a local bare test
  remote (never GitHub), puts test/fake-claude.mjs on the PATH as `claude`,
  and runs the real run-daily.ps1 for:

    1. Tuesday, Monday missed: blog requested, published with the day's posts.
    2. Wednesday: the day after an article, no blog requested.
    2b. Thursday: second article of the week requested and published.
    3. Next Monday, blog fails validation: posts still committed and pushed,
       blog set aside, blog alert logged.
    4. Next Tuesday: blog retried and published.
    5. Next Wednesday, usage limit: nothing committed, exit 1.
    6. Second trigger on Tuesday: skipped.

  Usage: powershell -ExecutionPolicy Bypass -File agents\social\test\run-daily-e2e.ps1
#>
$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$Work = Join-Path ([IO.Path]::GetTempPath()) ("nukt-e2e-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$Tree = Join-Path $Work 'repo'
$Remote = Join-Path $Work 'remote.git'
$Fake = Join-Path $Work 'bin'
$script:Failed = 0
$RemoteName = "e2e-" + [guid]::NewGuid().ToString("N").Substring(0, 6)  # worktrees share the repo config, so keep it unique and remove it after

function Assert-True([bool] $Condition, [string] $Name) {
  if ($Condition) { Write-Output "  PASS  $Name" } else { Write-Output "  FAIL  $Name"; $script:Failed++ }
}

function Invoke-Run([string] $Date, [string] $Mode) {
  $env:FAKE_MODE = $Mode
  $out = powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Tree 'agents\social\run-daily.ps1') -Today $Date 2>&1 | Out-String
  return [pscustomobject]@{ Exit = $LASTEXITCODE; Output = $out }
}

function Get-RemoteFiles { git -C $Tree ls-tree -r --name-only $RemoteName/e2e | Out-String }

try {
  New-Item -ItemType Directory -Force $Work, $Fake | Out-Null
  git -C $Repo worktree add -q --detach $Tree HEAD
  git init -q --bare $Remote
  Push-Location $Tree
  $ErrorActionPreference = 'Continue'
  git checkout -q -b e2e
  git remote add $RemoteName $Remote
  git push -q -u $RemoteName e2e 2>$null
  # Own dependencies (from npm's cache), never a link to the real node_modules: removing
  # the worktree afterwards must not be able to delete anything outside it.
  npm ci --prefer-offline --no-audit --no-fund --loglevel=error 2>&1 | Out-Null
  if (-not (Test-Path (Join-Path $Tree 'node_modules\vite'))) { throw 'npm ci failed in the test worktree' }
  Set-Content -Path (Join-Path $Fake 'claude.cmd') -Value "@node `"$Tree\agents\social\test\fake-claude.mjs`" %*" -Encoding ASCII
  $env:PATH = "$Fake;$env:PATH"
  $env:NUKT_ALERTS_OFF = "1"  # never email the owner from tests

  Write-Output '1. Tuesday 2027-03-09, Monday missed; Monday''s interrupted run left files behind'
  Set-Content -Path (Join-Path $Tree 'agents/social/queue/2027-03-08.json') -Value '{"date":"2027-03-08","posts":[]}'
  Copy-Item (Join-Path $Tree 'agents/social/worker/test/fixtures/images/sample.png') (Join-Path $Tree 'agents/social/images/2027-03-08-1.png')
  $r = Invoke-Run '2027-03-09' 'ok'
  $files = Get-RemoteFiles
  Assert-True ($r.Exit -eq 0) 'run succeeds'
  Assert-True ($files -notmatch '2027-03-08') 'interrupted run''s leftovers not published'
  $log = Get-ChildItem (Join-Path $Tree 'agents/social/logs') -Filter 'daily-*.log' | Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content -Raw
  Assert-True ($log -match 'Found leftovers from an interrupted run') 'leftovers set aside'
  Assert-True ($log -match 'Alert not sent \(NUKT_ALERTS_OFF\): Earlier run was interrupted') 'interrupted-run alert raised (suppressed in tests)'
  Assert-True ($r.Output -match 'plus a blog post') 'blog requested and published'
  Assert-True ($files -match 'src/content/blog/e2e-blog-2027-03-09.md') 'blog pushed'
  Assert-True ($files -match 'agents/social/queue/2027-03-09.json') 'posts pushed'

  Write-Output '2. Wednesday 2027-03-10'
  $r = Invoke-Run '2027-03-10' 'ok'
  $files = Get-RemoteFiles
  Assert-True ($r.Exit -eq 0) 'run succeeds'
  Assert-True ($r.Output -notmatch 'plus a blog post') 'no blog the day after one (needs a day between)'
  Assert-True ($files -notmatch 'e2e-blog-2027-03-10') 'no blog on back-to-back days'
  Assert-True ($files -match 'agents/social/queue/2027-03-10.json') 'posts pushed'

  Write-Output '2b. Thursday 2027-03-11: second article of the week'
  $r = Invoke-Run '2027-03-11' 'ok'
  $files = Get-RemoteFiles
  Assert-True ($r.Exit -eq 0 -and $r.Output -match 'plus a blog post') 'second blog requested and published'
  Assert-True ($files -match 'src/content/blog/e2e-blog-2027-03-11.md') 'second blog pushed'

  Write-Output '3. Next Monday 2027-03-15, blog fails validation'
  $r = Invoke-Run '2027-03-15' 'badblog'
  $files = Get-RemoteFiles
  Assert-True ($r.Exit -eq 0) 'run still succeeds'
  Assert-True ($files -match 'agents/social/queue/2027-03-15.json') 'posts still committed and pushed'
  Assert-True ($files -notmatch 'e2e-blog-2027-03-15') 'failed blog not published'
  $day = Get-Content -Raw (Join-Path $Tree 'agents/social/queue/2027-03-15.json') | ConvertFrom-Json
  Assert-True (-not [string]::IsNullOrEmpty($day.posts[0].schedule.facebook)) 'posts scheduled'
  $log = Get-ChildItem (Join-Path $Tree 'agents/social/logs') -Filter 'daily-*.log' | Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content -Raw
  Assert-True ($log -match "Blog problem: Blog post 'e2e-blog-2027-03-15' failed validation") 'blog alert raised'
  Assert-True ($log -match 'Alert not sent \(NUKT_ALERTS_OFF\): Blog post not published') 'blog alert raised (suppressed in tests)'
  Assert-True ((Get-ChildItem (Join-Path $Tree 'agents/social/logs') -Directory -Filter 'blog-failed-*').Count -ge 1) 'failed blog saved for review'
  Assert-True (-not (git status --porcelain)) 'working tree clean afterwards'

  Write-Output '4. Next Tuesday 2027-03-16, blog retried'
  $r = Invoke-Run '2027-03-16' 'ok'
  $files = Get-RemoteFiles
  Assert-True ($r.Exit -eq 0) 'run succeeds'
  Assert-True ($files -match 'src/content/blog/e2e-blog-2027-03-16.md') 'blog published on retry'

  Write-Output '5. Next Wednesday 2027-03-17, usage limit'
  $before = git rev-parse HEAD
  $r = Invoke-Run '2027-03-17' 'limit'
  Assert-True ($r.Exit -eq 1) 'run fails'
  Assert-True ($r.Output -match 'usage or rate limit') 'usage limit detected'
  Assert-True ((git rev-parse HEAD) -eq $before) 'nothing committed'
  Assert-True ((Get-RemoteFiles) -notmatch '2027-03-17') 'nothing pushed'
  Assert-True (-not (git status --porcelain)) 'partial output removed'

  Write-Output '6. Second trigger on 2027-03-16'
  $r = Invoke-Run '2027-03-16' 'ok'
  Assert-True ($r.Exit -eq 0 -and $r.Output -match 'already completed') 'skipped'

  Write-Output '6b. -BlogOnly on Thursday 2027-03-18 (no social run that day)'
  $env:FAKE_MODE = 'ok'
  $out = powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Tree 'agents\social\run-daily.ps1') -Today 2027-03-18 -BlogOnly 2>&1 | Out-String
  $blogOnlyExit = $LASTEXITCODE
  $files = Get-RemoteFiles
  Assert-True ($blogOnlyExit -eq 0 -and $out -match 'Blog-only run 2027-03-18 done') 'blog-only run succeeds'
  Assert-True ($files -match 'src/content/blog/e2e-blog-2027-03-18.md') 'blog article pushed'
  Assert-True ($files -notmatch 'queue/2027-03-18') 'no queue file written'
  $out = powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Tree 'agents\social\run-daily.ps1') -Today 2027-03-19 -BlogOnly 2>&1 | Out-String
  Assert-True ($LASTEXITCODE -eq 0 -and $out -match 'No blog article is due today') 'blog-only the next day: nothing due (needs a day between)'

  Write-Output '7. Task launcher (as Task Scheduler starts it, from outside the project)'
  $launcher = Join-Path $Tree 'agents\social\launch-daily.ps1'
  $env:LOCALAPPDATA = $Work  # keep the launcher's log inside the test folder
  $missing = powershell -NoProfile -ExecutionPolicy Bypass -File $launcher -ProjectRoot (Join-Path $Work 'no-such-drive') -WaitMinutes 0 2>&1 | Out-String
  $missingExit = $LASTEXITCODE
  $launcherLog = Get-Content -Raw (Join-Path $Work 'nukt-social\launcher.log')
  Assert-True ($missingExit -eq 1) 'project unavailable: exits 1'
  Assert-True ($launcherLog -match 'was not available for 0 minutes' -and $launcherLog -match 'Alert not sent \(NUKT_ALERTS_OFF\)') 'project unavailable: logged and alert raised (suppressed in tests)'
  Push-Location $Work
  $out = powershell -NoProfile -ExecutionPolicy Bypass -File $launcher -ProjectRoot $Tree 2>&1 | Out-String
  $launchExit = $LASTEXITCODE
  Pop-Location
  Assert-True ($launchExit -eq 0 -and $out -match 'queued and pushed|already completed') 'project available: starts run-daily.ps1 from outside the project'
}
catch {
  Write-Output "  FAIL  test aborted: $_"
  $script:Failed++
}
finally {
  Pop-Location -ErrorAction SilentlyContinue
  git -C $Repo worktree remove --force $Tree 2>$null
  git -C $Repo worktree prune 2>$null
  git -C $Repo branch -D e2e -q 2>$null
  git -C $Repo remote remove $RemoteName 2>$null
  Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
}

if ($script:Failed) { Write-Output "`n$($script:Failed) check(s) failed"; exit 1 }
Write-Output "`nAll end-to-end checks passed"
