[Setup]
AppName=Power Plant Efficiency
AppVersion=0.1
DefaultDirName={autopf}\PowerPlantEE
DefaultGroupName=Power Plant Efficiency
OutputDir=..\dist-installer
OutputBaseFilename=PowerPlantEE-Setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
[Files]
Source: "..\dist\PowerPlantEE\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
[Icons]
Name: "{group}\Power Plant Efficiency"; Filename: "{app}\PowerPlantEE.exe"
Name: "{autodesktop}\Power Plant Efficiency"; Filename: "{app}\PowerPlantEE.exe"
[Run]
Filename: "{app}\PowerPlantEE.exe"; Description: "Launch now"; Flags: postinstall nowait skipifsilent
