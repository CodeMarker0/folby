# Restrict automation to a disposable Folby installation and a new file.
param([int]$AppProcess,[string]$FileName,[string]$ExpectedName,[switch]$Cancel)
$ErrorActionPreference='Stop'
if((Get-Process -Id $AppProcess).ProcessName -notin @('qiye','Folby')){throw 'Unexpected test process'}
$Target=[IO.Path]::GetFullPath($FileName)
$Expected=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\.dev\native-'))
if(!$Target.StartsWith($Expected) -or (Test-Path -LiteralPath $Target)){throw 'Unsafe or existing test path'}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Dialogs {
    delegate bool Visitor(IntPtr w, IntPtr data);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string caption);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint id);
    [DllImport("user32.dll")]
    static extern int GetDlgCtrlID(IntPtr w);
    [DllImport("user32.dll")]
    static extern bool EnumChildWindows(IntPtr parent, Visitor callback, IntPtr state);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetClassName(IntPtr w,StringBuilder s,int n);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr SendMessage(IntPtr w,int m,IntPtr wp,string lp);
    [DllImport("user32.dll")]
    static extern bool PostMessage(IntPtr w,int m,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")]
    static extern IntPtr ReadMessage(IntPtr w, int msg, IntPtr size, StringBuilder text);
    public static bool Save(uint pid,string filename,string expected,bool cancel) {
        IntPtr h=IntPtr.Zero;
        while ((h=FindWindowEx(IntPtr.Zero,h,"#32770",null))!=IntPtr.Zero) {
            uint id;
            GetWindowThreadProcessId(h,out id);
            if(id!=pid)continue;
            IntPtr edit=IntPtr.Zero,ok=IntPtr.Zero;
            EnumChildWindows(h,(w,data)=>{
              var name=new StringBuilder(128);GetClassName(w,name,128);
              var ctrl=GetDlgCtrlID(w);
              if(name.ToString()=="Edit" && ctrl==1001)edit=w;
              if(name.ToString()=="Button" && ctrl==1)ok=w;
              return true;
            },IntPtr.Zero);
            if(edit!=IntPtr.Zero && ok!=IntPtr.Zero){
              if(!String.IsNullOrEmpty(expected)){
                var name=new StringBuilder(2048);
                ReadMessage(edit,13,(IntPtr)name.Capacity,name);
                if(name.Length==0)continue;
                if(name.ToString()!=expected)throw new Exception("Unexpected suggested name: " + name);
              }
              if(cancel)return PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);
              if(SendMessage(edit,12,IntPtr.Zero,filename)==IntPtr.Zero)return false;
              System.Threading.Thread.Sleep(140);
              return PostMessage(ok,245,IntPtr.Zero,IntPtr.Zero);
            }
        }
        return false;
    }
}
'@
$Until=[DateTime]::UtcNow.AddSeconds(8)
while([DateTime]::UtcNow -lt $Until){
  if([Dialogs]::Save($AppProcess,$Target,$ExpectedName,$Cancel.IsPresent)){exit 0}
  Start-Sleep -Milliseconds 160
}
throw 'Folby save dialog not found'
