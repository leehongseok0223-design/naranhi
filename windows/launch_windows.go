package main

import (
	"os/exec"
	"runtime"
	"syscall"
	"unsafe"
)

func openBrowser(address string) bool {
	return tryBrowsers(address, func(path, arg string) bool {
		cmd := exec.Command(path, arg)
		if cmd.Start() != nil {
			return false
		}
		// An existing Edge instance may take over the window immediately.
		go cmd.Wait()
		return true
	}, openDefaultBrowser)
}

func openDefaultBrowser(address string) bool {
	link, err := syscall.UTF16PtrFromString(address)
	if err != nil {
		return false
	}
	// Some registered shell handlers require an STA on the calling thread.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole := syscall.NewLazyDLL("ole32.dll")
	const apartmentThreaded = 2
	hr, _, _ := ole.NewProc("CoInitializeEx").Call(0, apartmentThreaded)
	if int32(hr) >= 0 {
		defer ole.NewProc("CoUninitialize").Call()
	}
	open := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	const showNormal = 1
	result, _, _ := open.Call(0, 0, uintptr(unsafe.Pointer(link)), 0, 0, showNormal)
	return result > 32
}

func showStartupError(message string) {
	title, _ := syscall.UTF16PtrFromString("나란히")
	text, _ := syscall.UTF16PtrFromString(message)
	const errorIcon = 0x10
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(
		0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), errorIcon)
}
