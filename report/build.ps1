param([string]$Tex = "t.tex", [int]$MaxRounds = 40)
# Compile with XeLaTeX; whenever a .sty/.cls/.tex/... is missing, install the MiKTeX package that provides it.
$map = @{ "subcaption" = "caption"; "multicol" = "tools"; "array" = "tools"; "tabularx" = "tools"; "longtable" = "tools";
          "tikz" = "pgf"; "pgffor" = "pgf"; "pgfkeys" = "pgf"; "xparse" = "l3packages"; "pdfpages" = "pdfpages";
          "tcbbreakable.code" = "tcolorbox"; "tikzlibraryfit.code" = "pgf" }
$base = [IO.Path]::GetFileNameWithoutExtension($Tex)
for ($i = 1; $i -le $MaxRounds; $i++) {
  Remove-Item "$base.pdf" -ErrorAction SilentlyContinue
  $out = cmd /c "xelatex -interaction=nonstopmode -halt-on-error $Tex 2>&1"
  if (Test-Path "$base.pdf") { Write-Host "PDF built (round $i)"; exit 0 }
  $m = $out | Select-String -Pattern "File ``([^']+)' not found" | Select-Object -First 1
  if (-not $m) { $out | Select-String -Pattern "^!" -Context 0,4 | Select-Object -First 3 | ForEach-Object { $_.ToString() }; exit 1 }
  $file = $m.Matches[0].Groups[1].Value
  $name = [IO.Path]::GetFileNameWithoutExtension($file)
  $pkg = if ($map.ContainsKey($name)) { $map[$name] } else { $name }
  Write-Host "missing $file -> installing package '$pkg'"
  $r = cmd /c "miktex --admin packages install $pkg 2>&1"
  if ($r -match "unknown package|not found|error") {
    # unknown package name: ask MiKTeX which package contains the file
    $q = cmd /c "miktex packages list --template ""{name}"" 2>nul"
    Write-Host "  could not install '$pkg' directly: $($r | Select-Object -First 1)"
    exit 1
  }
}
exit 1
