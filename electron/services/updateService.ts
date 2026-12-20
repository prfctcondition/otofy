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
}): string {
  const isDark = options.theme === 'dark';
  const bg = isDark ? '#0B0B0D' : '#FFFFFF';
  const border = isDark ? '#27272A' : '#E2E8F0';
  const titleColor = isDark ? '#FFFFFF' : '#142347';
  const subColor = isDark ? '#A1A1AA' : '#64748B';
  const trackBg = isDark ? '#27272A' : '#E2E8F0';
  const barColor = isDark ? '#FFFFFF' : '#142347';
  const safeInstaller = escapePsSingleQuoted(options.installerPath);
  const safeExe = escapePsSingleQuoted(options.exePath);
  const safeDir = escapePsSingleQuoted(options.installDir);
  const safeVer = escapePsSingleQuoted(options.targetVersion.replace(/^v/i, ''));

  return `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$installer = '${safeInstaller}'
$appExe = '${safeExe}'
$installDir = '${safeDir}'
$versionLabel = 'v${safeVer}'
$oldPid = ${Math.floor(options.oldPid)}
$scriptPath = $MyInvocation.MyCommand.Path

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Updating Otofy"
        Width="360" Height="142"
        WindowStartupLocation="CenterScreen"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ResizeMode="NoResize"
        ShowInTaskbar="True">
  <Border CornerRadius="20" Background="${bg}" BorderBrush="${border}" BorderThickness="1.2" Margin="10">
    <Border.Effect>
      <DropShadowEffect BlurRadius="22" ShadowDepth="6" Direction="270" Opacity="${isDark ? '0.65' : '0.18'}" Color="#000000"/>
    </Border.Effect>
    <StackPanel VerticalAlignment="Center" Margin="24,18">
      <TextBlock x:Name="TitleText" Text="Updating Otofy..." FontFamily="Segoe UI" FontSize="15" FontWeight="Bold" Foreground="${titleColor}"/>
      <TextBlock x:Name="StatusText" Text="Preparing update $versionLabel" FontFamily="Segoe UI" FontSize="11.5" Foreground="${subColor}" Margin="0,4,0,14"/>
      <Border CornerRadius="4" Height="6" Background="${trackBg}" ClipToBounds="True">
        <Border x:Name="ProgressFill" CornerRadius="4" Height="6" Background="${barColor}" HorizontalAlignment="Left" Width="28"/>
      </Border>
    </StackPanel>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)
$statusText = $window.FindName('StatusText')
$progressFill = $window.FindName('ProgressFill')

$script:phase = 'wait_old'
$script:progress = 8.0
$script:waitTicks = 0
$script:installerProc = $null
$maxBarWidth = 292.0

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(120)

$timer.Add_Tick({
  if ($script:phase -eq 'wait_old') {
    $script:waitTicks++
    $stillRunning = $false
    try {
      $p = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
      if ($p) { $stillRunning = $true }
    } catch {}
    if (-not $stillRunning -or $script:waitTicks -ge 80) {
      $statusText.Text = "Installing $versionLabel..."
      $script:progress = 18.0
      $progressFill.Width = ($script:progress / 100.0) * $maxBarWidth
      try {
        $argStr = "/S --updated /D=$installDir"
        $script:installerProc = Start-Process -FilePath $installer -ArgumentList $argStr -PassThru
        $script:phase = 'installing'
      } catch {
        $script:phase = 'done'
      }
    }
  }
  elseif ($script:phase -eq 'installing') {
    if ($script:progress -lt 90.0) {
      $script:progress = [Math]::Min(90.0, $script:progress + 1.4)
      $progressFill.Width = ($script:progress / 100.0) * $maxBarWidth
    }
    if ($null -eq $script:installerProc -or $script:installerProc.HasExited) {
      $progressFill.Width = $maxBarWidth
      $statusText.Text = "Launching Otofy..."
      $script:phase = 'launch'
      $script:waitTicks = 0
    }
  }
  elseif ($script:phase -eq 'launch') {
    $script:waitTicks++
    if ($script:waitTicks -ge 3) {
      try {
        if (Test-Path $appExe) {
          Start-Process -FilePath $appExe -ArgumentList '--updated'
        }
      } catch {}
      $timer.Stop()
      $window.Close()
      try { if (Test-Path $installer) { Remove-Item -Path $installer -Force } } catch {}
      try { if ($scriptPath -and (Test-Path $scriptPath)) { Remove-Item -Path $scriptPath -Force } } catch {}
    }
  }
  else {
    $timer.Stop()
    $window.Close()
    try { if ($scriptPath -and (Test-Path $scriptPath)) { Remove-Item -Path $scriptPath -Force } } catch {}
  }
})

$window.Add_Loaded({ $timer.Start() })
[void]$window.ShowDialog()
`;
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
      hasUpdate,
      canAutoInstall: Boolean(hasUpdate && bestExeAsset && bestExeAsset.browser_download_url),
      currentVersion,
      latestVersion: tagName || currentVersion,
      releaseUrl: data?.html_url || `https://github.com/${repo}/releases`,
      downloadUrl: bestExeAsset?.browser_download_url,
      fileName: bestExeAsset?.name,
      fileSize: bestExeAsset?.size,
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
        const installerUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tagName)}/Otofy-Windows-installer.exe`;
        const checkResult: UpdateCheckResult = {
          hasUpdate,
          canAutoInstall: hasUpdate,
          currentVersion,
          latestVersion: tagName,
          releaseUrl: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tagName)}`,
          downloadUrl: installerUrl,
          fileName: 'Otofy-Windows-installer.exe',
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
          ? 'No standalone Windows .exe installer attached to this release.'
          : 'Could not resolve download URL for the update.',
      };
    }

    const tempDir = os.tmpdir();
    const installerName = check.fileName || 'Otofy-Update.exe';
    const destinationPath = path.join(tempDir, installerName);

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
      const splashScriptPath = path.join(tempDir, `otofy-updater-${Date.now()}.ps1`);

      setTimeout(() => {
        try {
          if (process.platform === 'win32') {
            const scriptContent = buildSilentUpdaterSplashScript({
              installerPath: destinationPath,
              exePath,
              installDir,
              targetVersion: check?.latestVersion || '',
              oldPid: process.pid,
              theme,
            });
            fs.writeFileSync(splashScriptPath, '\uFEFF' + scriptContent, 'utf8');

            const ps = spawn(
              'powershell.exe',
              ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', splashScriptPath],
              { detached: true, stdio: 'ignore', windowsHide: true }
            );
            ps.unref();
          } else {
            const child = spawn(destinationPath, ['/S', '--updated', `/D=${installDir}`], {
              detached: true,
              stdio: 'ignore',
            });
            child.unref();
          }
          app.quit();
        } catch (spawnErr) {
          console.error('[UpdateService] Splash launcher failed, falling back to silent NSIS:', spawnErr);
          try {
            const fallback = spawn(destinationPath, ['/S', '--updated', `/D=${installDir}`], {
              detached: true,
              stdio: 'ignore',
            });
            fallback.unref();
            app.quit();
          } catch (fbErr) {
            console.error('[UpdateService] Fallback silent installer failed:', fbErr);
          }
        }
      }, 350);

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
