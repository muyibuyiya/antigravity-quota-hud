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
        SizeToContent="WidthAndHeight"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ResizeMode="NoResize">
  <Grid>
    <!-- Collapsible Dual-Ring Mini Orb -->
    <Border Name="OrbBorder"
            Visibility="Collapsed"
            Width="58" Height="58"
            CornerRadius="29"
            Background="#EB111827"
            BorderBrush="#4838BDF8"
            BorderThickness="1"
            Cursor="Hand">
      <Grid>
        <Canvas Width="56" Height="56">
          <!-- Outer Track (5h Quota) -->
          <Ellipse Width="46" Height="46" Canvas.Left="5" Canvas.Top="5"
                   Stroke="#2A94A3B8" StrokeThickness="4.2"/>
          <Path Name="OuterArc" Stroke="#10B981" StrokeThickness="4.2"
                StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>

          <!-- Inner Track (Weekly Quota) -->
          <Ellipse Width="34" Height="34" Canvas.Left="11" Canvas.Top="11"
                   Stroke="#2494A3B8" StrokeThickness="3.4"/>
          <Path Name="InnerArc" Stroke="#38BDF8" StrokeThickness="3.4"
                StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
        </Canvas>
        <TextBlock Name="OrbCenterText"
                   Text="--"
                   Foreground="#F8FAFC"
                   FontSize="12"
                   FontWeight="Bold"
                   HorizontalAlignment="Center"
                   VerticalAlignment="Center"/>
      </Grid>
    </Border>

    <!-- Full Detail Floating Card -->
    <Border Name="CardBorder"
            Visibility="Visible"
            Width="264"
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
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <Ellipse Name="StatusDot" Width="8" Height="8" Fill="#10B981" VerticalAlignment="Center" Margin="0,0,7,0"/>
          <TextBlock Grid.Column="1" Name="TitleText" Text="Quota HUD" Foreground="#F8FAFC" FontSize="12" FontWeight="SemiBold" VerticalAlignment="Center"/>
          <Button Grid.Column="2" Name="ModeBtn" Content="◎" Width="22" Height="20"
                  Background="Transparent" Foreground="#94A3B8" BorderThickness="0"
                  FontSize="12" Cursor="Hand" VerticalAlignment="Center" Margin="0,0,2,0"
                  ToolTip="收纳为双环悬浮球 / Collapse to mini orb"/>
          <Button Grid.Column="3" Name="CloseBtn" Content="✕" Width="20" Height="20"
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
  </Grid>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)

$orbBorder = $window.FindName('OrbBorder')
$outerArc = $window.FindName('OuterArc')
$innerArc = $window.FindName('InnerArc')
$orbCenterText = $window.FindName('OrbCenterText')

$cardBorder = $window.FindName('CardBorder')
$statusDot = $window.FindName('StatusDot')
$modeBtn = $window.FindName('ModeBtn')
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

$brushOk = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#10B981')
$brushWarn = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#F59E0B')
$brushDanger = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#EF4444')
$brushMuted = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#94A3B8')
$brushAccent = (New-Object System.Windows.Media.BrushConverter).ConvertFromString('#38BDF8')

$script:mode = 'card'          # 'card' (pinned expanded) | 'orb' (collapsed mini orb, hover to expand)
$script:hoverExpanded = $false
$script:isDragging = $false
$script:lang = 'zh-CN'
$script:anchorRight = 0.0
$script:anchorBottom = 0.0

function Get-LevelBrush($pct, $warn, $danger, $okBrush = $brushOk) {
  if ($null -eq $pct) { return $brushMuted }
  if ($pct -lt $danger) { return $brushDanger }
  if ($pct -lt $warn) { return $brushWarn }
  return $okBrush
}

function Set-ArcPath($pathEl, [double]$cx, [double]$cy, [double]$r, $pct) {
  if ($null -eq $pct) {
    $pathEl.Data = $null
    return
  }
  $clamped = [Math]::Max(0.0, [Math]::Min(99.99, [double]$pct))
  if ($clamped -lt 0.2) {
    $pathEl.Data = $null
    return
  }

  $sweep = ($clamped / 100.0) * 360.0
  $rad = ($sweep - 90.0) * [Math]::PI / 180.0
  $startPt = New-Object System.Windows.Point ($cx, ($cy - $r))
  $endPt = New-Object System.Windows.Point (($cx + $r * [Math]::Cos($rad)), ($cy + $r * [Math]::Sin($rad)))
  $size = New-Object System.Windows.Size ($r, $r)
  $isLarge = ($sweep -gt 180.0)

  $arc = New-Object System.Windows.Media.ArcSegment ($endPt, $size, 0.0, $isLarge, [System.Windows.Media.SweepDirection]::Clockwise, $true)
  $fig = New-Object System.Windows.Media.PathFigure
  $fig.StartPoint = $startPt
  $fig.IsClosed = $false
  $fig.Segments.Add($arc) | Out-Null

  $geo = New-Object System.Windows.Media.PathGeometry
  $geo.Figures.Add($fig) | Out-Null
  $pathEl.Data = $geo
}

function Sync-AnchorPosition {
  $window.UpdateLayout()
  $work = [System.Windows.SystemParameters]::WorkArea
  $w = $window.ActualWidth
  $h = $window.ActualHeight
  if ($w -le 0 -or $h -le 0) { return }

  $targetLeft = $script:anchorRight - $w
  $targetTop = $script:anchorBottom - $h

  $clampedLeft = [Math]::Max($work.Left + 6, [Math]::Min($work.Right - $w - 6, $targetLeft))
  $clampedTop = [Math]::Max($work.Top + 6, [Math]::Min($work.Bottom - $h - 6, $targetTop))

  $window.Left = $clampedLeft
  $window.Top = $clampedTop
}

function Update-ModeButtonVisual {
  $isEn = ($script:lang -eq 'en')
  if ($script:mode -eq 'card') {
    $modeBtn.Content = '◎'
    $modeBtn.Foreground = $brushMuted
    $modeBtn.ToolTip = if ($isEn) { 'Collapse to dual-ring orb' } else { '收纳为双环悬浮球' }
  } else {
    $modeBtn.Content = '📌'
    $modeBtn.Foreground = $brushAccent
    $modeBtn.ToolTip = if ($isEn) { 'Pin as expanded floating HUD' } else { '固定为完整浮窗' }
  }
}

function Apply-ViewVisibility {
  $showCard = ($script:mode -eq 'card') -or $script:hoverExpanded
  if ($showCard) {
    $orbBorder.Visibility = [System.Windows.Visibility]::Collapsed
    $cardBorder.Visibility = [System.Windows.Visibility]::Visible
  } else {
    $cardBorder.Visibility = [System.Windows.Visibility]::Collapsed
    $orbBorder.Visibility = [System.Windows.Visibility]::Visible
  }
  Update-ModeButtonVisual
  Sync-AnchorPosition
}

# Hover debounce timers for Orb <-> Card
$hoverOpenTimer = New-Object System.Windows.Threading.DispatcherTimer
$hoverOpenTimer.Interval = [TimeSpan]::FromMilliseconds(140)
$hoverOpenTimer.Add_Tick({
  $hoverOpenTimer.Stop()
  if ($script:mode -eq 'orb' -and -not $script:isDragging -and $orbBorder.IsMouseOver) {
    $script:hoverExpanded = $true
    Apply-ViewVisibility
  }
})

$hoverCloseTimer = New-Object System.Windows.Threading.DispatcherTimer
$hoverCloseTimer.Interval = [TimeSpan]::FromMilliseconds(260)
$hoverCloseTimer.Add_Tick({
  $hoverCloseTimer.Stop()
  if ($script:mode -eq 'orb' -and -not $script:isDragging -and -not $cardBorder.IsMouseOver -and -not $orbBorder.IsMouseOver) {
    $script:hoverExpanded = $false
    Apply-ViewVisibility
  }
})

$orbBorder.Add_MouseEnter({
  if ($script:mode -eq 'orb' -and -not $script:isDragging) {
    $hoverCloseTimer.Stop()
    $hoverOpenTimer.Start()
  }
})

$orbBorder.Add_MouseLeave({
  $hoverOpenTimer.Stop()
})

$cardBorder.Add_MouseEnter({
  $hoverCloseTimer.Stop()
})

$cardBorder.Add_MouseLeave({
  if ($script:mode -eq 'orb' -and -not $script:isDragging) {
    $hoverCloseTimer.Start()
  }
})

$orbBorder.Add_MouseLeftButtonDown({
  if ($_.LeftButton -eq [System.Windows.Input.MouseButtonState]::Pressed) {
    $hoverOpenTimer.Stop()
    $hoverCloseTimer.Stop()
    $script:isDragging = $true
    $oldLeft = $window.Left
    $oldTop = $window.Top
    $window.DragMove()
    $script:isDragging = $false
    $script:anchorRight = $window.Left + $window.ActualWidth
    $script:anchorBottom = $window.Top + $window.ActualHeight

    # Treat stationary click on orb as "pin expanded card"
    if ([Math]::Abs($window.Left - $oldLeft) -lt 3 -and [Math]::Abs($window.Top - $oldTop) -lt 3) {
      $script:mode = 'card'
      $script:hoverExpanded = $false
      Apply-ViewVisibility
    }
  }
})

$cardBorder.Add_MouseLeftButtonDown({
  if ($_.LeftButton -eq [System.Windows.Input.MouseButtonState]::Pressed) {
    $hoverCloseTimer.Stop()
    $script:isDragging = $true
    $window.DragMove()
    $script:isDragging = $false
    $script:anchorRight = $window.Left + $window.ActualWidth
    $script:anchorBottom = $window.Top + $window.ActualHeight
  }
})

$modeBtn.Add_Click({
  $hoverOpenTimer.Stop()
  $hoverCloseTimer.Stop()
  if ($script:mode -eq 'card') {
    $script:mode = 'orb'
    $script:hoverExpanded = $false
  } else {
    $script:mode = 'card'
    $script:hoverExpanded = $false
  }
  Apply-ViewVisibility
})

$closeBtn.Add_Click({ $window.Close() })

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

  if ($s.language) {
    $script:lang = [string]$s.language
    Update-ModeButtonVisual
  }

  $warn = if ($s.warnThreshold) { [double]$s.warnThreshold } else { 50.0 }
  $danger = if ($s.dangerThreshold) { [double]$s.dangerThreshold } else { 20.0 }

  # Gemini 5h (Card + Outer Ring)
  if ($null -ne $s.g5hPct) {
    $p = [double]$s.g5hPct
    $b = Get-LevelBrush $p $warn $danger $brushOk
    $g5hPct.Text = ('{0:N1}%' -f $p)
    $g5hPct.Foreground = $b
    $g5hBar.Background = $b
    $g5hBar.Width = [Math]::Max(0, [Math]::Min($barMaxWidth, $barMaxWidth * ($p / 100.0)))
    $g5hLabel.Text = if ($s.g5hLabel) { [string]$s.g5hLabel } else { 'Gemini 5h' }

    $outerArc.Stroke = $b
    Set-ArcPath $outerArc 28.0 28.0 23.0 $p
    $orbCenterText.Text = [string][int][Math]::Round($p)
    $orbCenterText.Foreground = $b
  }

  # Gemini Weekly (Card + Inner Ring)
  if ($null -ne $s.gwPct) {
    $p = [double]$s.gwPct
    $b = Get-LevelBrush $p $warn $danger $brushOk
    $gwPct.Text = ('{0:N1}%' -f $p)
    $gwPct.Foreground = $b
    $gwBar.Background = $b
    $gwBar.Width = [Math]::Max(0, [Math]::Min($barMaxWidth, $barMaxWidth * ($p / 100.0)))
    $gwLabel.Text = if ($s.gwLabel) { [string]$s.gwLabel } else { 'Gemini Weekly' }

    # Inner ring uses cyan when healthy to distinguish from outer 5h ring, and amber/red on alert
    $innerBrush = Get-LevelBrush $p $warn $danger $brushAccent
    $innerArc.Stroke = $innerBrush
    Set-ArcPath $innerArc 28.0 28.0 17.0 $p
  }

  # Overall status dot
  $worstPct = 100.0
  if ($null -ne $s.g5hPct) { $worstPct = [Math]::Min($worstPct, [double]$s.g5hPct) }
  if ($null -ne $s.gwPct) { $worstPct = [Math]::Min($worstPct, [double]$s.gwPct) }
  $statusDot.Fill = Get-LevelBrush $worstPct $warn $danger $brushOk

  # Token telemetry (pre-localized by sidecar)
  if ($s.convLine) { $convTokenText.Text = [string]$s.convLine }
  if ($s.cacheSpeedLine) { $cacheSpeedText.Text = [string]$s.cacheSpeedLine }
  if ($s.todayLine) { $todayTokenText.Text = [string]$s.todayLine }
  if ($s.contextLine) { $contextText.Text = [string]$s.contextLine }
}

$window.Add_Loaded({
  $work = [System.Windows.SystemParameters]::WorkArea
  $script:anchorRight = $work.Right - 18
  $script:anchorBottom = $work.Bottom - 18
  Apply-ViewVisibility
  Update-Ui
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(1500)
$timer.Add_Tick({ Update-Ui })
$timer.Start()

$window.ShowDialog() | Out-Null
