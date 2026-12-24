import { app, WebContents } from 'electron';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';

export interface UpdateCheckResult {
  hasUpdate: boolean;
  canAutoInstall: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseUrl?: string;
  downloadUrl?: string;
  fileName?: string;
  fileSize?: number;
  releaseNotes?: string;
  error?: string;
}

export interface UpdateDownloadProgress {
  percent: number;
  transferred: number;
  total: number;
}

function parseSemver(v: string): [number, number, number] {
  const clean = v.replace(/^v/i, '').trim();
  const parts = clean.split('.').map((p) => parseInt(p, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function isNewerVersion(current: string, latest: string): boolean {
  const [cMaj, cMin, cPat] = parseSemver(current);
  const [lMaj, lMin, lPat] = parseSemver(latest);

  if (lMaj > cMaj) return true;
  if (lMaj < cMaj) return false;
  if (lMin > cMin) return true;
  if (lMin < cMin) return false;
  return lPat > cPat;
}

function escapePsSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

function buildSilentUpdaterSplashScript(options: {
  installerPath: string;
  exePath: string;
  installDir: string;
  targetVersion: string;
  oldPid: number;
  theme: 'light' | 'dark';
  readyPath: string;
  logPath: string;
  tempDir: string;
}): string {
  const isDark = options.theme === 'dark';
  const bg = isDark ? '#0B0B0D' : '#FFFFFF';
  const border = isDark ? '#27272A' : '#E2E8F0';
  const titleColor = isDark ? '#FFFFFF' : '#142347';
  const subColor = isDark ? '#A1A1AA' : '#64748B';
  const trackBg = isDark ? '#27272A' : '#E2E8F0';
  const barColor = isDark ? '#FFFFFF' : '#142347';
  const btnHoverBg = isDark ? '#27272A' : '#F1F5F9';
  const safeInstaller = escapePsSingleQuoted(options.installerPath);
  const safeExe = escapePsSingleQuoted(options.exePath);
  const safeDir = escapePsSingleQuoted(options.installDir);
  const safeVer = escapePsSingleQuoted(
    options.targetVersion.replace(/^v/i, '').replace(/[^0-9A-Za-z._-]/g, '') || 'latest'
  );
  const safeReady = escapePsSingleQuoted(options.readyPath);
  const safeLog = escapePsSingleQuoted(options.logPath);
  const safeTemp = escapePsSingleQuoted(options.tempDir);

  return `
$ErrorActionPreference = 'SilentlyContinue'
$installer = '${safeInstaller}'
$appExe = '${safeExe}'
$installDir = '${safeDir}'
$versionLabel = 'v${safeVer}'
$oldPid = ${Math.floor(options.oldPid)}
$readyPath = '${safeReady}'
$logPath = '${safeLog}'
$tempDir = '${safeTemp}'
$scriptPath = $MyInvocation.MyCommand.Path

function Write-UpdaterLog([string]$msg) {
  try {
    $ts = (Get-Date).ToString('o')
    "[$ts] $msg" | Out-File -LiteralPath $logPath -Encoding utf8 -Append
  } catch {}
}

function Cleanup-TempFiles([bool]$removeInstaller) {
  try { if ($readyPath -and (Test-Path -LiteralPath $readyPath)) { Remove-Item -LiteralPath $readyPath -Force } } catch {}
  if ($removeInstaller) {
    try { if ($installer -and (Test-Path -LiteralPath $installer)) { Remove-Item -LiteralPath $installer -Force } } catch {}
  }
  try { if ($scriptPath -and (Test-Path -LiteralPath $scriptPath)) { Remove-Item -LiteralPath $scriptPath -Force } } catch {}
}

try {
  "ready" | Set-Content -LiteralPath $readyPath -Encoding utf8
  "=== Otofy updater start (pid=$PID, apt=$([System.Threading.Thread]::CurrentThread.GetApartmentState())) ===" | Set-Content -LiteralPath $logPath -Encoding utf8
  Write-UpdaterLog "target=$versionLabel oldPid=$oldPid installDir=$installDir installer=$installer"
} catch {}

$wpfReady = $false
try {
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
  [xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Updating Otofy"
        Width="360" Height="142"
        WindowStartupLocation="CenterScreen"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="False"
        ResizeMode="CanMinimize"
        ShowInTaskbar="True">
  <Border x:Name="CardBorder" CornerRadius="20" Background="${bg}" BorderBrush="${border}" BorderThickness="1.2" Margin="10">
    <Border.Effect>
      <DropShadowEffect BlurRadius="22" ShadowDepth="6" Direction="270" Opacity="${isDark ? '0.65' : '0.18'}" Color="#000000"/>
    </Border.Effect>
    <Grid>
      <Button x:Name="MinimizeBtn" Width="26" Height="26" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,12,14,0" Cursor="Hand" ToolTip="Minimize" Background="Transparent" BorderThickness="0" Foreground="${subColor}">
        <Button.Template>
          <ControlTemplate TargetType="Button">
            <Border x:Name="BtnBg" CornerRadius="8" Background="Transparent">
              <TextBlock Text="&#x2212;" FontFamily="Segoe UI" FontSize="15" FontWeight="SemiBold" HorizontalAlignment="Center" VerticalAlignment="Center" Margin="0,-2,0,0" Foreground="{TemplateBinding Foreground}"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="BtnBg" Property="Background" Value="${btnHoverBg}"/>
                <Setter Property="Foreground" Value="${titleColor}"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Button.Template>
      </Button>
      <StackPanel VerticalAlignment="Center" Margin="24,18">
        <TextBlock x:Name="TitleText" Text="Updating Otofy..." FontFamily="Segoe UI" FontSize="15" FontWeight="Bold" Foreground="${titleColor}" Margin="0,0,28,0"/>
        <TextBlock x:Name="StatusText" Text="Closing Otofy..." FontFamily="Segoe UI" FontSize="11.5" Foreground="${subColor}" Margin="0,4,0,14"/>
        <Border x:Name="TrackBorder" CornerRadius="4" Height="6" Background="${trackBg}" ClipToBounds="True">
          <Border x:Name="ProgressFill" CornerRadius="4" Height="6" Background="${barColor}" HorizontalAlignment="Left" Width="28"/>
        </Border>
      </StackPanel>
    </Grid>
  </Border>
</Window>
"@
  $reader = New-Object System.Xml.XmlNodeReader $xaml
  $window = [Windows.Markup.XamlReader]::Load($reader)
  $statusText = $window.FindName('StatusText')
  $trackBorder = $window.FindName('TrackBorder')
  $progressFill = $window.FindName('ProgressFill')
  $minimizeBtn = $window.FindName('MinimizeBtn')
  $cardBorder = $window.FindName('CardBorder')
  if ($null -ne $minimizeBtn) {
    $minimizeBtn.Add_Click({
      try { $window.WindowState = [System.Windows.WindowState]::Minimized } catch {}
    })
  }
  if ($null -ne $cardBorder) {
    $cardBorder.Add_MouseLeftButtonDown({
      param($sender, $e)
      try {
        if ($e.LeftButton -eq [System.Windows.Input.MouseButtonState]::Pressed) {
          $window.DragMove()
        }
      } catch {}
    })
  }
  $wpfReady = ($null -ne $window -and $null -ne $statusText -and $null -ne $progressFill)
} catch {
  Write-UpdaterLog "WPF init failed, falling back to headless install: $($_.Exception.Message)"
}

function Test-OtofyStillRunning {
  try {
    if ($oldPid -gt 0 -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
      return $true
    }
  } catch {}
  try {
    $normExe = [System.IO.Path]::GetFullPath($appExe).ToLowerInvariant()
    $procs = Get-Process -Name 'Otofy' -ErrorAction SilentlyContinue
    foreach ($proc in $procs) {
      try {
        if ($proc.Path -and ([System.IO.Path]::GetFullPath($proc.Path).ToLowerInvariant() -eq $normExe)) {
          return $true
        }
      } catch {}
    }
  } catch {}
  return $false
}

if (-not $wpfReady) {
  $deadline = (Get-Date).AddSeconds(15)
  while ((Test-OtofyStillRunning) -and ((Get-Date) -lt $deadline)) {
    Start-Sleep -Milliseconds 150
  }
  Start-Sleep -Milliseconds 400
  try {
    $argStr = "/S --updated /D=$installDir"
    Write-UpdaterLog "Headless start installer: $installer $argStr"
    $p = Start-Process -FilePath $installer -ArgumentList $argStr -WorkingDirectory $tempDir -PassThru -Wait
    try { $null = $p.Handle } catch {}
    Write-UpdaterLog "Headless installer exit code: $($p.ExitCode)"
    Start-Sleep -Milliseconds 300
    if (Test-Path -LiteralPath $appExe) {
      Start-Process -FilePath $appExe -ArgumentList '--updated' -WorkingDirectory $installDir
      Write-UpdaterLog "Headless relaunched Otofy"
    }
    Cleanup-TempFiles $true
  } catch {
    Write-UpdaterLog "Headless update error: $($_.Exception.Message)"
    Cleanup-TempFiles $false
  }
  exit 0
}

$script:phase = 'wait_old'
$script:progress = 8.0
$script:waitTicks = 0
$script:installerProc = $null
$script:installOk = $false

function Set-ProgressBar([double]$pct) {
  try {
    $w = if ($trackBorder -and $trackBorder.ActualWidth -gt 0) { $trackBorder.ActualWidth } else { 289.0 }
    $progressFill.Width = [Math]::Max(18.0, [Math]::Min($w, ($pct / 100.0) * $w))
  } catch {}
}

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(120)

$timer.Add_Tick({
  if ($script:phase -eq 'wait_old') {
    $script:waitTicks++
    if (-not (Test-OtofyStillRunning) -or $script:waitTicks -ge 125) {
      $statusText.Text = "Installing $versionLabel..."
      $script:progress = 18.0
      Set-ProgressBar $script:progress
      $script:waitTicks = 0
      $script:phase = 'settle'
    }
  }
  elseif ($script:phase -eq 'settle') {
    $script:waitTicks++
    if ($script:waitTicks -ge 4) {
      try {
        if (-not (Test-Path -LiteralPath $installer)) {
          Write-UpdaterLog "Installer missing: $installer"
          $script:phase = 'done'
          return
        }
        $argStr = "/S --updated /D=$installDir"
        Write-UpdaterLog "Launching installer: $installer $argStr"
        $script:installerProc = Start-Process -FilePath $installer -ArgumentList $argStr -WorkingDirectory $tempDir -PassThru
        try { $null = $script:installerProc.Handle } catch {}
        $script:phase = 'installing'
      } catch {
        Write-UpdaterLog "Installer launch failed: $($_.Exception.Message)"
        $script:phase = 'done'
      }
    }
  }
  elseif ($script:phase -eq 'installing') {
    if ($script:progress -lt 90.0) {
      $script:progress = [Math]::Min(90.0, $script:progress + 1.2)
      Set-ProgressBar $script:progress
    }
    if ($null -eq $script:installerProc -or $script:installerProc.HasExited) {
      $exitCode = if ($null -ne $script:installerProc) { $script:installerProc.ExitCode } else { -1 }
      Write-UpdaterLog "Installer exited with code: $exitCode"
      $script:installOk = ($exitCode -eq 0)
      Set-ProgressBar 100.0
      $statusText.Text = "Launching Otofy..."
      $script:phase = 'launch'
      $script:waitTicks = 0
    }
  }
  elseif ($script:phase -eq 'launch') {
    $script:waitTicks++
    if ($script:waitTicks -ge 4) {
      try {
        if (Test-Path -LiteralPath $appExe) {
          Start-Process -FilePath $appExe -ArgumentList '--updated' -WorkingDirectory $installDir
          Write-UpdaterLog "Relaunched Otofy: $appExe --updated"
        } else {
          Write-UpdaterLog "Executable missing after install: $appExe"
        }
      } catch {
        Write-UpdaterLog "Relaunch failed: $($_.Exception.Message)"
      }
      $timer.Stop()
      $window.Close()
      Cleanup-TempFiles $script:installOk
    }
  }
  else {
    $timer.Stop()
    $window.Close()
    Cleanup-TempFiles $false
  }
})

$window.Add_Loaded({
  Set-ProgressBar 10.0
  $timer.Start()
})
[void]$window.ShowDialog()
`;
}

function getSystemPowerShellPath(): string {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidate = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

function waitForFile(filePath: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      try {
        if (fs.existsSync(filePath)) {
          resolve(true);
          return;
        }
      } catch {}
      if (Date.now() - start >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(check, 50);
    };
    check();
  });
}

type LinuxPackageFlavor = 'appimage' | 'deb' | 'rpm' | 'pacman';

function detectLinuxPackageFlavor(): LinuxPackageFlavor {
  if (process.env.APPIMAGE) return 'appimage';
  try {
    if (fs.existsSync('/etc/os-release')) {
      const content = fs.readFileSync('/etc/os-release', 'utf8').toLowerCase();
      if (/\b(debian|ubuntu|kali|mint|pop|zorin|elementary|mx)\b/.test(content)) return 'deb';
      if (/\b(fedora|rhel|centos|rocky|alma|opensuse|suse|nobara|bazzite)\b/.test(content)) return 'rpm';
      if (/\b(arch|manjaro|endeavouros|cachyos|garuda|steamos)\b/.test(content)) return 'pacman';
    }
  } catch {}
  return 'appimage';
}

function selectAssetForPlatform(
  rawAssets: any[]
): { asset: any | null; canAutoInstall: boolean; fallbackFileName: string } {
  if (process.platform === 'linux') {
    const flavor = detectLinuxPackageFlavor();
    const byExt = (ext: string) =>
      rawAssets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith(ext));

    if (flavor === 'appimage') {
      const appImage = byExt('.appimage');
      return {
        asset: appImage || null,
        canAutoInstall: Boolean(process.env.APPIMAGE && appImage?.browser_download_url),
        fallbackFileName: 'Otofy-Linux-x64.AppImage',
      };
    }
    if (flavor === 'deb') {
      const deb = byExt('.deb') || byExt('.appimage');
      return { asset: deb || null, canAutoInstall: false, fallbackFileName: 'Otofy-Linux-x64.deb' };
    }
    if (flavor === 'rpm') {
      const rpm = byExt('.rpm') || byExt('.appimage');
      return { asset: rpm || null, canAutoInstall: false, fallbackFileName: 'Otofy-Linux-x64.rpm' };
    }
    if (flavor === 'pacman') {
      const pac = byExt('.pacman') || byExt('.tar.gz') || byExt('.appimage');
      return { asset: pac || null, canAutoInstall: false, fallbackFileName: 'Otofy-Linux-x64.pacman' };
    }
  }

  // Windows (default)
  const exeAssets = rawAssets.filter(
    (a) => a?.name && typeof a.name === 'string' && a.name.toLowerCase().endsWith('.exe')
  );
  const bestExeAsset =
    exeAssets.find(
      (a) =>
        a.name.toLowerCase().includes('windows-installer') ||
        a.name.toLowerCase().includes('installer') ||
        a.name.toLowerCase().includes('setup')
    ) || exeAssets[0];

  return {
    asset: bestExeAsset || null,
    canAutoInstall: Boolean(process.platform === 'win32' && bestExeAsset?.browser_download_url),
    fallbackFileName: 'Otofy-Windows-installer.exe',
  };
}

class UpdateService {
  private activeDownloadController: AbortController | null = null;
  private cachedCheckResult: UpdateCheckResult | null = null;

  private parseReleasePayload(
    data: any,
    currentVersion: string,
    repo: string
  ): UpdateCheckResult {
    const tagName = data?.tag_name || data?.name || '';
    const cleanLatest = String(tagName).replace(/^v/i, '');
    const hasUpdate = isNewerVersion(currentVersion, cleanLatest);

    const rawAssets: any[] = Array.isArray(data?.assets) ? data.assets : [];
    const { asset, canAutoInstall } = selectAssetForPlatform(rawAssets);

    return {
      hasUpdate,
      canAutoInstall: Boolean(hasUpdate && canAutoInstall),
      currentVersion,
      latestVersion: tagName || currentVersion,
      releaseUrl: data?.html_url || `https://github.com/${repo}/releases`,
      downloadUrl: asset?.browser_download_url,
      fileName: asset?.name,
      fileSize: asset?.size,
      releaseNotes: data?.body || 'No release notes provided.',
    };
  }

  public async checkForUpdates(): Promise<UpdateCheckResult> {
    const currentVersion = app.getVersion() || '1.1.9';
    const repo = 'prfctcondition/otofy';
    const headers = {
      'User-Agent': `Otofy-App-v${currentVersion}`,
      Accept: 'application/vnd.github.v3+json',
    };

    const jsonSources = [
      `https://otofy-cloud.otofy.workers.dev/v1/update/latest`,
      `https://api.github.com/repos/${repo}/releases/latest`,
    ];

    let lastError = 'Failed to check for updates.';

    // Tiers 1 & 2: Edge-cached Cloudflare Worker proxy (immune to CGNAT/VPN rate limits) -> GitHub API
    for (const url of jsonSources) {
      try {
        const res = await fetch(url, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          if (res.status === 404) {
            return {
              hasUpdate: false,
              canAutoInstall: false,
              currentVersion,
              latestVersion: currentVersion,
              releaseNotes: 'No new releases found on GitHub.',
            };
          }
          lastError = `${url} returned ${res.status}`;
          continue;
        }
        const data: any = await res.json();
        if (data?.tag_name || data?.name) {
          const checkResult = this.parseReleasePayload(data, currentVersion, repo);
          this.cachedCheckResult = checkResult;
          return checkResult;
        }
      } catch (err: any) {
        lastError = err?.message || lastError;
      }
    }

    // Tier 3: Zero-API-limit redirect check via github.com/<repo>/releases/latest
    try {
      const redirectRes = await fetch(`https://github.com/${repo}/releases/latest`, {
        redirect: 'manual',
        headers: { 'User-Agent': `Otofy-App-v${currentVersion}` },
        signal: AbortSignal.timeout(10_000),
      });
      const location = redirectRes.headers.get('location') || '';
      const tagMatch = location.match(/\/releases\/tag\/([^/?#]+)/i);
      if (tagMatch && tagMatch[1]) {
        const tagName = decodeURIComponent(tagMatch[1]);
        const cleanLatest = tagName.replace(/^v/i, '');
        const hasUpdate = isNewerVersion(currentVersion, cleanLatest);
        const { fallbackFileName } = selectAssetForPlatform([]);
        const canAuto =
          process.platform === 'win32' ||
          (process.platform === 'linux' && Boolean(process.env.APPIMAGE));
        const installerUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tagName)}/${fallbackFileName}`;
        const checkResult: UpdateCheckResult = {
          hasUpdate,
          canAutoInstall: hasUpdate && canAuto,
          currentVersion,
          latestVersion: tagName,
          releaseUrl: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tagName)}`,
          downloadUrl: installerUrl,
          fileName: fallbackFileName,
          releaseNotes: `Version ${tagName} is available on GitHub.`,
        };
        this.cachedCheckResult = checkResult;
        return checkResult;
      }
    } catch (err: any) {
      lastError = err?.message || lastError;
    }

    console.warn('[UpdateService] All update sources failed:', lastError);
    return {
      hasUpdate: false,
      canAutoInstall: false,
      currentVersion,
      latestVersion: currentVersion,
      error: lastError,
    };
  }

  public async downloadAndInstall(
    sender?: WebContents,
    theme: 'light' | 'dark' = 'dark'
  ): Promise<{ success: boolean; error?: string }> {
    let check = this.cachedCheckResult;
    if (!check || !check.downloadUrl) {
      check = await this.checkForUpdates();
    }

    if (!check.downloadUrl) {
      return {
        success: false,
        error: check.canAutoInstall === false
          ? 'Automatic installation is not available for this package format. Please download the update from the release page.'
          : 'Could not resolve download URL for the update.',
      };
    }

    // On Linux, only AppImage supports rootless atomic in-place self-update.
    // System packages (.deb / .rpm / .pacman) require sudo/package manager, so direct users to the download.
    if (process.platform === 'linux' && !process.env.APPIMAGE) {
      return {
        success: false,
        error: 'System Linux packages (.deb/.rpm/.pacman) must be updated via your package manager. Please download the new package from GitHub Releases.',
      };
    }

    const tempDir = os.tmpdir();
    const isLinuxAppImage = process.platform === 'linux' && Boolean(process.env.APPIMAGE);
    const appImagePath = isLinuxAppImage ? path.resolve(process.env.APPIMAGE!) : '';
    const installerName = check.fileName || (isLinuxAppImage ? 'Otofy-Linux-x64.AppImage' : 'Otofy-Update.exe');
    const destinationPath = isLinuxAppImage
      ? `${appImagePath}.update-${Date.now()}`
      : path.join(tempDir, installerName);

    this.activeDownloadController = new AbortController();

    try {
      const response = await fetch(check.downloadUrl, {
        signal: this.activeDownloadController.signal,
        headers: {
          'User-Agent': `Otofy-App-v${app.getVersion()}`,
        },
      });

      if (!response.ok || !response.body) {
        throw new Error(`Failed to download installer: ${response.status} ${response.statusText}`);
      }

      const totalBytes = Number(response.headers.get('content-length')) || check.fileSize || 0;
      let transferredBytes = 0;

      const fileStream = fs.createWriteStream(destinationPath);
      const reader = response.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        if (value) {
          transferredBytes += value.length;
          fileStream.write(Buffer.from(value));

          const percent = totalBytes > 0 ? Math.round((transferredBytes / totalBytes) * 100) : 0;
          if (sender) {
            try {
              sender.send('updater:download-progress', {
                percent,
                transferred: transferredBytes,
                total: totalBytes,
              } as UpdateDownloadProgress);
            } catch {}
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream.end(() => resolve());
        fileStream.on('error', reject);
      });

      console.log(`[UpdateService] Update downloaded successfully to: ${destinationPath}`);

      // Launch Spotify-style silent in-place updater splash (NSIS /S --updated /D=<installDir>)
      // Preserves exact install dir & Desktop shortcut position and auto-relaunches Otofy.
      const exePath = app.getPath('exe');
      const installDir = path.dirname(exePath);
      const stamp = Date.now();
      const splashScriptPath = path.join(tempDir, `otofy-updater-${stamp}.ps1`);
      const readyPath = path.join(tempDir, `otofy-updater-${stamp}.ready`);
      const logPath = path.join(tempDir, 'otofy-updater-last.log');

      setTimeout(async () => {
        try {
          if (process.platform === 'win32') {
            const scriptContent = buildSilentUpdaterSplashScript({
              installerPath: destinationPath,
              exePath,
              installDir,
              targetVersion: check?.latestVersion || '',
              oldPid: process.pid,
              theme,
              readyPath,
              logPath,
              tempDir,
            });
            fs.writeFileSync(splashScriptPath, '\uFEFF' + scriptContent, 'utf8');

            // NOTE: On Windows 11, spawn('powershell.exe', ..., { detached: true, windowsHide: true })
            // passes DETACHED_PROCESS which causes powershell.exe to exit code 0 silently without running -File.
            // Launching through a short non-detached Start-Process wrapper cleanly breaks away from the
            // parent job/process group and survives app.quit() with zero visible console window.
            const psExe = getSystemPowerShellPath();
            const launchCmd = `Start-Process -FilePath '${escapePsSingleQuoted(psExe)}' -ArgumentList '-STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${escapePsSingleQuoted(splashScriptPath)}"' -WindowStyle Hidden -WorkingDirectory '${escapePsSingleQuoted(tempDir)}'`;
            const encodedCmd = Buffer.from(launchCmd, 'utf16le').toString('base64');

            const launcher = spawn(
              psExe,
              ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encodedCmd],
              { detached: false, stdio: 'ignore', windowsHide: true }
            );
            launcher.on('error', (err) => {
              console.error('[UpdateService] PowerShell launcher error:', err);
            });
            launcher.unref();

            const started = await waitForFile(readyPath, 3500);
            if (!started) {
              console.warn('[UpdateService] Splash ready beacon timed out, falling back to direct silent NSIS.');
              const fallback = spawn(destinationPath, ['/S', '--updated', `/D=${installDir}`], {
                detached: true,
                stdio: 'ignore',
                windowsVerbatimArguments: true,
              });
              fallback.unref();
            }
          } else if (isLinuxAppImage && appImagePath) {
            // Native Linux AppImage atomic in-place self-update (no PowerShell, no sudo)
            fs.chmodSync(destinationPath, 0o755);
            fs.renameSync(destinationPath, appImagePath);
            const relaunched = spawn(appImagePath, ['--updated'], {
              detached: true,
              stdio: 'ignore',
              env: { ...process.env, APPIMAGE: appImagePath },
            });
            relaunched.unref();
          } else {
            // macOS or other non-Windows fallback
            return;
          }
          app.quit();
        } catch (spawnErr) {
          console.error('[UpdateService] Splash launcher failed, falling back to silent NSIS:', spawnErr);
          try {
            const fallback = spawn(destinationPath, ['/S', '--updated', `/D=${installDir}`], {
              detached: true,
              stdio: 'ignore',
              windowsVerbatimArguments: true,
            });
            fallback.unref();
            app.quit();
          } catch (fbErr) {
            console.error('[UpdateService] Fallback silent installer failed:', fbErr);
          }
        }
      }, 250);

      return { success: true };
    } catch (err: any) {
      console.error('[UpdateService] Download error:', err);
      try {
        if (fs.existsSync(destinationPath)) {
          fs.unlinkSync(destinationPath);
        }
      } catch {}
      return { success: false, error: err?.message || 'Download failed' };
    } finally {
      this.activeDownloadController = null;
    }
  }

  public cancelDownload(): void {
    if (this.activeDownloadController) {
      this.activeDownloadController.abort();
      this.activeDownloadController = null;
    }
  }
}

export const updateService = new UpdateService();
export default updateService;
