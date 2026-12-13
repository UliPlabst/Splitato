#Requires -Version 7.4

<#
.SYNOPSIS
Deploys Splitato: the backend to the server (systemd service) and the frontend to GitHub Pages.

.DESCRIPTION
If splitato.service is not installed on the server yet, the service definition (splitato-backend/splitato.service)
is copied to /etc/systemd/system, the directories it needs are created and the service is enabled.
A config.json is created in its working directory if there is none.

.EXAMPLE
./deploy.ps1                  # backend and frontend
./deploy.ps1 --onlyBackend    # or -OnlyBackend
./deploy.ps1 --onlyFrontend   # or -OnlyFrontend
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [switch] $OnlyFrontend,
    [switch] $OnlyBackend,
    # Picks up the "--onlyFrontend" / "--onlyBackend" spelling, which PowerShell does not bind to switches
    [Parameter(ValueFromRemainingArguments)]
    [string[]] $RemainingArguments
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

foreach ($argument in $RemainingArguments) {
    switch ($argument) {
        '--onlyFrontend' { $OnlyFrontend = $true }
        '--onlyBackend' { $OnlyBackend = $true }
        default { throw "Unknown argument '$argument'. Use --onlyFrontend or --onlyBackend." }
    }
}
if ($OnlyFrontend -and $OnlyBackend) {
    throw 'Use either --onlyFrontend or --onlyBackend, not both.'
}
$deployBackend = -not $OnlyFrontend
$deployFrontend = -not $OnlyBackend

$projectDirectory = Split-Path -Parent $PSScriptRoot
$backendProject = Join-Path $projectDirectory 'splitato-backend/Splitato/Splitato.csproj'
$serviceFile = Join-Path $projectDirectory 'splitato-backend/splitato.service'
$frontendDirectory = Join-Path $projectDirectory 'splitato-frontend'
$remote = 'root@91.99.173.216'
$serviceName = 'splitato.service'
# Must match WorkingDirectory and ExecStart in splitato.service
$remoteBaseDirectory = '/home/root/splitato'
$remotePublishDirectory = "$remoteBaseDirectory/publish/"
$remoteResourcesDirectory = "$remoteBaseDirectory/resources"
$serviceUser = 'www-data'
# Only used to create config.json on the first install: the reverse proxy for the API must forward to this port
$backendPort = 5001

function Invoke-CheckedCommand {
    param([string] $Command, [string[]] $Arguments)

    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Command exited with code $LASTEXITCODE."
    }
}

$requiredCommands = @()
if ($deployBackend) { $requiredCommands += @('dotnet', 'ssh', 'rsync') }
if ($deployFrontend) { $requiredCommands += @('npm') }
foreach ($command in $requiredCommands) {
    if (-not (Get-Command $command -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "Required command '$command' was not found on PATH."
    }
}

function Deploy-Backend {
    $workingDirectory = [System.IO.Directory]::CreateTempSubdirectory('splitato-deploy-').FullName
    $publishDirectory = Join-Path $workingDirectory 'publish'
    $controlPath = Join-Path $workingDirectory 'ssh'
    $sshOptions = @('-S', $controlPath, '-o', 'ControlMaster=no', '-o', 'BatchMode=yes')
    $rsyncShell = "ssh -S '$controlPath' -o ControlMaster=no -o BatchMode=yes"
    $sessionOpen = $false

    function Invoke-Remote([string] $RemoteCommand) {
        Invoke-CheckedCommand 'ssh' ($sshOptions + @($remote, $RemoteCommand))
    }

    function Test-Remote([string] $RemoteCommand) {
        & ssh @sshOptions $remote $RemoteCommand
        return $LASTEXITCODE -eq 0
    }

    function Copy-ToRemote([string] $LocalFile, [string] $RemotePath, [string] $Mode) {
        Invoke-CheckedCommand 'rsync' @(
            '--compress', "--chmod=F$Mode", '--rsh', $rsyncShell, '--', $LocalFile, "${remote}:$RemotePath"
        )
    }

    try {
        Write-Host 'Publishing the backend for Linux x64.'
        Invoke-CheckedCommand 'dotnet' @(
            'publish', $backendProject, '-c', 'Release', '-r', 'linux-x64',
            '--self-contained', '--output', $publishDirectory
        )

        Write-Host "Connecting to $remote. Enter the SSH password when prompted."
        Invoke-CheckedCommand 'ssh' @(
            '-MNf', '-S', $controlPath, '-o', 'ControlPersist=no', '-o', 'BatchMode=no',
            '-o', 'PreferredAuthentications=keyboard-interactive,password', $remote
        )
        $sessionOpen = $true

        $serviceInstalled = Test-Remote "sudo systemctl cat $serviceName > /dev/null 2>&1"
        $deploymentError = $null
        try {
            if ($serviceInstalled) {
                Write-Host "Stopping $serviceName."
                Invoke-Remote "sudo systemctl stop $serviceName"
            }
            else {
                Write-Host "$serviceName is not installed yet, it will be installed after the backend is synced."
            }

            Invoke-Remote "sudo mkdir -p '$remotePublishDirectory' '$remoteResourcesDirectory'"

            Write-Host 'Syncing the published backend.'
            Invoke-CheckedCommand 'rsync' @(
                '--archive', '--compress', '--no-owner', '--no-group', '--delay-updates',
                '--rsh', $rsyncShell, '--', "$publishDirectory/", "${remote}:$remotePublishDirectory"
            )

            if (-not $serviceInstalled) {
                Write-Host "Installing $serviceName."
                # systemd does not accept the CRLF line endings of the checked out file
                $unitFile = Join-Path $workingDirectory $serviceName
                $unit = (Get-Content -LiteralPath $serviceFile -Raw) -replace "`r`n", "`n"
                [System.IO.File]::WriteAllText($unitFile, $unit)
                Copy-ToRemote $unitFile "/etc/systemd/system/$serviceName" '644'

                # The service writes its database and vapid.json to its working directory
                Invoke-Remote "sudo chown ${serviceUser}:${serviceUser} '$remoteResourcesDirectory'"
                if (-not (Test-Remote "test -f '$remoteResourcesDirectory/config.json'")) {
                    $domain = (Get-Content -LiteralPath (Join-Path $frontendDirectory 'CNAME') -Raw).Trim()
                    Write-Host "Creating config.json for https://$domain, listening on 127.0.0.1:$backendPort."
                    $configFile = Join-Path $workingDirectory 'config.json'
                    $config = [ordered]@{ Domain = "https://$domain"; Port = $backendPort; IpAddress = '127.0.0.1' }
                    [System.IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json))
                    Copy-ToRemote $configFile "$remoteResourcesDirectory/config.json" '640'
                    Invoke-Remote "sudo chown ${serviceUser}:${serviceUser} '$remoteResourcesDirectory/config.json'"
                }

                Invoke-Remote "sudo systemctl daemon-reload && sudo systemctl enable $serviceName"
            }
        }
        catch {
            $deploymentError = $_
            throw
        }
        finally {
            Write-Host "Starting $serviceName."
            try {
                Invoke-Remote "sudo systemctl start $serviceName"
            }
            catch {
                if ($null -eq $deploymentError) {
                    throw
                }
                Write-Warning "Starting $serviceName also failed. $($_.Exception.Message)"
            }
        }
    }
    finally {
        if ($sessionOpen) {
            & ssh -S $controlPath -O exit $remote
        }
        Remove-Item -LiteralPath $workingDirectory -Recurse -Force
    }
}

function Deploy-Frontend {
    Write-Host 'Deploying the frontend.'
    Push-Location -LiteralPath $frontendDirectory
    try {
        # The deploy script explicitly runs predeploy after building dist.
        Invoke-CheckedCommand 'npm' @('run', 'deploy', '--ignore-scripts')
    }
    finally {
        Pop-Location
    }
}

if ($deployBackend) {
    Deploy-Backend
}
if ($deployFrontend) {
    Deploy-Frontend
}

Write-Host 'Deployment complete.'
