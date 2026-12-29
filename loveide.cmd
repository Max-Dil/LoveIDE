@echo off
rem Start LoveIDE from sources: loveide.cmd [project folder]. Run "npm install" once before that.
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0." %*
