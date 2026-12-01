# Publishes the presentation (the website/ folder) to GitHub Pages.
#   https://fouad3966.github.io/Smart-house-in-seige/
# How: the content of website/ becomes the root of the gh-pages branch, which GitHub Pages serves.
# Run from the repository folder AFTER committing your changes on main:
#   powershell -ExecutionPolicy Bypass -File .\publish-pages.ps1
$ErrorActionPreference = "Continue"
Set-Location $PSScriptRoot
if (git status --porcelain -- website) { Write-Host "website/ has uncommitted changes - commit them first." -ForegroundColor Red; exit 1 }
cmd /c "git branch -D gh-pages-publish >nul 2>&1"
cmd /c "git subtree split --prefix website -b gh-pages-publish 2>&1"
if ($LASTEXITCODE -ne 0) { Write-Host "subtree split failed" -ForegroundColor Red; exit 1 }
cmd /c "git push -f origin gh-pages-publish:gh-pages 2>&1"
$ok = $LASTEXITCODE -eq 0
cmd /c "git branch -D gh-pages-publish >nul 2>&1"
if ($ok) { Write-Host "Published. The site updates within ~1 minute: https://fouad3966.github.io/Smart-house-in-seige/" -ForegroundColor Green }
else { Write-Host "Push failed - see the output above." -ForegroundColor Red }
