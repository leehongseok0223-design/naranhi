package main

import (
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

// Native shell picker. The web view can only request a dialog, not specify a path.
func chooseDriveFolder() (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole := syscall.NewLazyDLL("ole32.dll")
	shell := syscall.NewLazyDLL("shell32.dll")
	const apartmentThreaded = 2
	result, _, _ := ole.NewProc("CoInitializeEx").Call(0, apartmentThreaded)
	if int32(result) < 0 {
		return "", os.ErrInvalid
	}
	defer ole.NewProc("CoUninitialize").Call()
	type browseInfo struct {
		owner, root        uintptr
		displayName, title *uint16
		flags              uint32
		callback, param    uintptr
		image              int32
	}
	title, _ := syscall.UTF16PtrFromString("나란히 보관함을 저장할 내 드라이브 폴더를 선택하세요.")
	var display [260]uint16
	const foldersOnly, newDialog = 1, 0x40
	info := browseInfo{title: title, displayName: &display[0], flags: foldersOnly | newDialog}
	item, _, _ := shell.NewProc("SHBrowseForFolderW").Call(uintptr(unsafe.Pointer(&info)))
	if item == 0 {
		return "", nil
	}
	defer ole.NewProc("CoTaskMemFree").Call(item)
	var path [32768]uint16
	ok, _, _ := shell.NewProc("SHGetPathFromIDListEx").Call(item, uintptr(unsafe.Pointer(&path[0])), uintptr(len(path)), 0)
	if ok == 0 {
		return "", os.ErrInvalid
	}
	return syscall.UTF16ToString(path[:]), nil
}
