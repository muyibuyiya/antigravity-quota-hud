param(
  [Parameter(Mandatory = $true)]
  [string]$StateFile,
  [int]$ParentPid = 0
)

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Quota HUD"
        Width="264"
        SizeToContent="Height"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ResizeMode="NoResize">
  <Border Name="RootBorder"
          CornerRadius="12"
          Background="#E8111827"
          BorderBrush="#4838BDF8"
          BorderThickness="1"
          Padding="12,9,12,10">
    <StackPanel>
      <!-- Header -->
      <Grid Margin="0,0,0,7">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto"/>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <Ellipse Name="StatusDot" Width="8" Height="8" Fill="#10B981" VerticalAlignment="Center" Margin="0,0,7,0"/>
        <TextBlock Grid.Column="1" Name="TitleText" Text="Quota HUD" Foreground="#F8FAFC" FontSize="12" FontWeight="SemiBold" VerticalAlignment="Center"/>
        <Button Grid.Column="2" Name="CloseBtn" Content="✕" Width="20" Height="20"
                Background="Transparent" Foreground="#94A3B8" BorderThickness="0"
                FontSize="11" Cursor="Hand" VerticalAlignment="Center"/>
      </Grid>

      <!-- Gemini 5h -->
      <Grid Margin="0,0,0,2">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <TextBlock Name="G5hLabel" Text="Gemini 5h" Foreground="#CBD5E1" FontSize="11"/>
        <TextBlock Grid.Column="1" Name="G5hPct" Text="--" Foreground="#10B981" FontSize="11.5" FontWeight="Bold"/>
      </Grid>
      <Border Height="5" CornerRadius="3" Background="#2894A3B8" Margin="0,0,0,6">
        <Border Name="G5hBar" HorizontalAlignment="Left" Width="0" CornerRadius="3" Background="#10B981"/>
      </Border>

      <!-- Gemini Weekly -->
      <Grid Margin="0,0,0,2">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <TextBlock Name="GwLabel" Text="Gemini 每周" Foreground="#CBD5E1" FontSize="11"/>
        <TextBlock Grid.Column="1" Name="GwPct" Text="--" Foreground="#10B981" FontSize="11.5" FontWeight="Bold"/>
      </Grid>
      <Border Height="5" CornerRadius="3" Background="#2894A3B8" Margin="0,0,0,8">
        <Border Name="GwBar" HorizontalAlignment="Left" Width="0" CornerRadius="3" Background="#10B981"/>
      </Border>

      <!-- Divider -->
      <Rectangle Height="1" Fill="#2694A3B8" Margin="0,0,0,7"/>

      <!-- Token Telemetry -->
      <Grid Margin="0,0,0,3">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <TextBlock Name="ConvTokenText" Text="会话 --" Foreground="#E2E8F0" FontSize="10.5"/>
        <TextBlock Grid.Column="1" Name="CacheSpeedText" Text="缓存 --" Foreground="#38BDF8" FontSize="10.5" FontWeight="SemiBold"/>
      </Grid>
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <TextBlock Name="TodayTokenText" Text="今日 --" Foreground="#94A3B8" FontSize="10"/>
        <TextBlock Grid.Column="1" Name="ContextText" Text="上下文 --" Foreground="#94A3B8" FontSize="10"/>
      </Grid>
    </StackPanel>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)

$statusDot = $window.FindName('StatusDot')
$closeBtn = $window.FindName('CloseBtn')
$g5hLabel = $window.FindName('G5hLabel')
$g5hPct = $window.FindName('G5hPct')
$g5hBar = $window.FindName('G5hBar')
$gwLabel = $window.FindName('GwLabel')
$gwPct = $window.FindName('GwPct')
$gwBar = $window.FindName('GwBar')
$convTokenText = $window.FindName('ConvTokenText')
$cacheSpeedText = $window.FindName('CacheSpeedText')
$todayTokenText = $window.FindName('TodayTokenText')
$contextText = $window.FindName('ContextText')

$closeBtn.Add_Click({ $window.Close() })
$window.Add_MouseLeftButtonDown({
  if ($_.LeftButton -eq [System.Windows.Input.MouseButtonState]::Pressed) {
    $window.DragMove()
  }
})

$brushOk = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#10B981')
$brushWarn = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#F59E0B')
$brushDanger = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#EF4444')
$brushMuted = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#94A3B8')

function Get-LevelBrush($pct, $warn, $danger) {
  if ($null -eq $pct) { return $brushMuted }
  if ($pct -lt $danger) { return $brushDanger }
  if ($pct -lt $warn) { return $brushWarn }
  return $brushOk
}

function Format-Tok($n) {
  if ($null -eq $n -or $n -le 0) { return '0' }
  if ($n -ge 1000000) { return ('{0:N2}M' -f ($n / 1000000)) }
  if ($n -ge 1000) { return ('{0:N1}k' -f ($n / 1000)) }
  return [string][int]$n
}

$barMaxWidth = 238.0

function Update-Ui {
  if ($ParentPid -gt 0) {
    $parent = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    if (-not $parent) {
      $window.Close()
      return
    }
  }

  if (-not (Test-Path $StateFile)) { return }
  try {
    $raw = [System.IO.File]::ReadAllText($StateFile, [System.Text.Encoding]::UTF8)
    if (-not $raw) { return }
    $s = $raw | ConvertFrom-Json
  } catch {
    return
  }

  $warn = if ($s.warnThreshold) { [double]$s.warnThreshold } else { 50.0 }
  $danger = if ($s.dangerThreshold) { [double]$s.dangerThreshold } else { 20.0 }

  # Gemini 5h
  if ($null -ne $s.g5hPct) {
    $p = [double]$s.g5hPct
    $b = Get-LevelBrush $p $warn $danger
    $g5hPct.Text = ('{0:N1}%' -f $p)
    $g5hPct.Foreground = $b
    $g5hBar.Background = $b
    $g5hBar.Width = [Math]::Max(0, [Math]::Min($barMaxWidth, $barMaxWidth * ($p / 100.0)))
    $g5hLabel.Text = if ($s.g5hLabel) { [string]$s.g5hLabel } else { 'Gemini 5h' }
  }

  # Gemini Weekly
  if ($null -ne $s.gwPct) {
    $p = [double]$s.gwPct
    $b = Get-LevelBrush $p $warn $danger
    $gwPct.Text = ('{0:N1}%' -f $p)
    $gwPct.Foreground = $b
    $gwBar.Background = $b
    $gwBar.Width = [Math]::Max(0, [Math]::Min($barMaxWidth, $barMaxWidth * ($p / 100.0)))
    $gwLabel.Text = if ($s.gwLabel) { [string]$s.gwLabel } else { 'Gemini Weekly' }
  }

  # Overall status dot
  $worstPct = 100.0
  if ($null -ne $s.g5hPct) { $worstPct = [Math]::Min($worstPct, [double]$s.g5hPct) }
  if ($null -ne $s.gwPct) { $worstPct = [Math]::Min($worstPct, [double]$s.gwPct) }
  $statusDot.Fill = Get-LevelBrush $worstPct $warn $danger

  # Token telemetry (pre-localized by sidecar)
  if ($s.convLine) { $convTokenText.Text = [string]$s.convLine }
  if ($s.cacheSpeedLine) { $cacheSpeedText.Text = [string]$s.cacheSpeedLine }
  if ($s.todayLine) { $todayTokenText.Text = [string]$s.todayLine }
  if ($s.contextLine) { $contextText.Text = [string]$s.contextLine }
}

$window.Add_Loaded({
  $work = [System.Windows.SystemParameters]::WorkArea
  $window.Left = $work.Right - $window.ActualWidth - 18
  $window.Top = $work.Bottom - $window.ActualHeight - 18
  Update-Ui
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(1500)
$timer.Add_Tick({ Update-Ui })
$timer.Start()

$window.ShowDialog() | Out-Null
