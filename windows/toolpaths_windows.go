package main

import (
	"encoding/binary"
	"path/filepath"
	"syscall"
	"unicode/utf16"
)

// Only read the two search paths. Existing processes keep the old environment
// when an installer updates the user or machine PATH.
func configuredToolDirs() toolRoots {
	var dirs toolRoots
	for _, source := range []struct {
		root syscall.Handle
		key  string
	}{
		{syscall.HKEY_LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Control\Session Manager\Environment`},
		{syscall.HKEY_CURRENT_USER, `Environment`},
	} {
		var key syscall.Handle
		sub, _ := syscall.UTF16PtrFromString(source.key)
		if syscall.RegOpenKeyEx(source.root, sub, 0, syscall.KEY_QUERY_VALUE, &key) != nil {
			continue
		}
		for _, dir := range filepath.SplitList(pathSetting(key, "Path")) {
			dirs.path = append(dirs.path, expandInstallRoot(dir))
		}
		dirs.prefixes = append(dirs.prefixes, expandInstallRoot(pathSetting(key, "NPM_CONFIG_PREFIX")))
		syscall.RegCloseKey(key)
	}
	return dirs
}

func pathSetting(key syscall.Handle, name string) string {
	field, _ := syscall.UTF16PtrFromString(name)
	var kind, size uint32
	if syscall.RegQueryValueEx(key, field, nil, &kind, nil, &size) != nil || size < 2 || size > 65536 {
		return ""
	}
	raw := make([]byte, size)
	if syscall.RegQueryValueEx(key, field, nil, &kind, &raw[0], &size) != nil || size%2 != 0 || (kind != syscall.REG_SZ && kind != syscall.REG_EXPAND_SZ) {
		return ""
	}
	units := make([]uint16, size/2)
	for i := range units {
		units[i] = binary.LittleEndian.Uint16(raw[2*i:])
		if units[i] == 0 {
			units = units[:i]
			break
		}
	}
	return string(utf16.Decode(units))
}
