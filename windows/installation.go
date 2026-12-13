package main

import (
	"os"
	"os/exec"
	"path/filepath"
)

// Only these package IDs are eligible. The browser supplies neither shell text
// nor file paths. Paths with spaces, quotes or metacharacters stay data.
func installer(name string) (string, *exec.Cmd) {
	shell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if !installedFile(shell) {
		shell = ""
	}
	return installationPlan(name, shell)
}

func installationPlan(name, shell string) (string, *exec.Cmd) {
	var id, pkg string
	switch name {
	case "codex":
		id, pkg = "OpenAI.Codex", "@openai/codex"
	case "claude":
		id, pkg = "Anthropic.ClaudeCode", "@anthropic-ai/claude-code"
	default:
		return "", nil
	}

	alias := filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "WindowsApps", "winget.exe")
	winget := alias
	if !installedFile(alias) {
		winget = findTool("winget.exe")
	}
	if winget != "" {
		if shell == "" {
			return "winget", exec.Command(winget, "install", "--id", id, "--exact", "--source", "winget")
		}
		return "winget", installInPowerShell(shell, "NARANHI_WINGET="+winget, "NARANHI_ID="+id)
	}
	if node, script := nodePath(), npmScript("npm"); node != "" && script != "" {
		if shell == "" {
			return "npm", exec.Command(node, script, "install", "--global", pkg)
		}
		return "npm", installInPowerShell(shell, "NARANHI_NODE="+node, "NARANHI_NPM="+script, "NARANHI_PACKAGE="+pkg)
	}
	if shell != "" && localToolPath(alias) {
		return "store", installInPowerShell(shell, "NARANHI_WINGET="+alias, "NARANHI_ID="+id, "NARANHI_STORE=1")
	}
	return "", nil
}

// Leave package agreements and elevation prompts in the visible console.
// When App Installer is missing, wait a bounded time for the user to add it
// in Microsoft Store. Closing this console cancels the wait.
const installScript = `$ErrorActionPreference = 'Stop'
try {
    $Host.UI.RawUI.WindowTitle = '나란히 - 구독 AI 설치'
    if ($env:NARANHI_STORE) {
        Write-Host 'Microsoft Store에서 앱 설치 관리자를 설치하거나 업데이트하세요. 완료되면 자동으로 계속합니다.'
        Start-Process 'ms-windows-store://pdp/?ProductId=9NBLGGH4NNS1'
        $limit = [DateTime]::UtcNow.AddMinutes(5)
        while (-not (Test-Path -LiteralPath $env:NARANHI_WINGET -PathType Leaf)) {
            if ([DateTime]::UtcNow -ge $limit) { throw '앱 설치 관리자를 설치한 다음 나란히에서 다시 시도하세요.' }
            Start-Sleep -Seconds 2
        }
    }
    if ($env:NARANHI_NPM) {
        Write-Host '설치 중' $env:NARANHI_PACKAGE
        & $env:NARANHI_NODE $env:NARANHI_NPM install --global $env:NARANHI_PACKAGE
    } else {
        Write-Host '설치 중' $env:NARANHI_ID
        & $env:NARANHI_WINGET install --id $env:NARANHI_ID --exact --source winget
    }
    if ($LASTEXITCODE -ne 0) { throw ('설치 종료 코드 ' + $LASTEXITCODE) }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Yellow
    Read-Host 'Enter 키를 누른 뒤 나란히에서 설치 상태를 확인하세요'
    exit 1
}
exit 0`

func installInPowerShell(shell string, env ...string) *exec.Cmd {
	cmd := exec.Command(shell, "-NoLogo", "-NoProfile", "-Command", installScript)
	cmd.Env = env
	return cmd
}
