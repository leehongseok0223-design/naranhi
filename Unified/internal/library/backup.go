package library

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// Version 1 uses AES-256-GCM with a fresh random nonce per 1 MiB chunk.
// Header = magic, random salt, plaintext byte count. Authenticate this header
// and each chunk's position to detect truncation, substitution and reordering.
const (
	backupMagic = "NRHBAK1\n"
	chunkSize   = 1 << 20
	maxBackup   = 16 << 30
	headerSize  = 32
)

var (
	ErrBackupPassword = errors.New("백업 암호는 8자 이상, 1,024바이트 이내로 입력하세요.")
	ErrBackupFormat   = errors.New("백업 파일이 손상되었거나 암호가 올바르지 않습니다.")
	ErrCatalog        = errors.New("사용할 수 없는 보관함입니다. 파일 손상 여부와 앱 버전을 확인해 주세요.")
)

func ValidatePassword(password string) error {
	if len(password) > 1024 || !utf8.ValidString(password) || utf8.RuneCountInString(strings.TrimSpace(password)) < 8 {
		return ErrBackupPassword
	}
	return nil
}

// OpenExisting never creates the path, even if a removable disk has gone away.
func OpenExisting(path string) (*Store, error) {
	if !filepath.IsAbs(path) {
		return nil, ErrCatalog
	}
	return connectCatalog(path, true)
}

func checkSnapshot(db *sql.DB) error {
	var app, version, bad int
	var integrity string
	if db.QueryRow("PRAGMA application_id").Scan(&app) != nil || app != applicationID ||
		db.QueryRow("PRAGMA user_version").Scan(&version) != nil || version != schemaVersion ||
		db.QueryRow("SELECT count(*) FROM sqlite_schema WHERE type IN ('trigger','view')").Scan(&bad) != nil || bad != 0 ||
		db.QueryRow("PRAGMA integrity_check(1)").Scan(&integrity) != nil || integrity != "ok" ||
		db.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&bad) != nil || bad != 0 {
		return ErrCatalog
	}
	for _, query := range []string{"SELECT " + columns + " FROM papers LIMIT 0", "SELECT paper_id,page,provider,source_hash,body FROM translations LIMIT 0"} {
		rows, err := db.Query(query)
		if err != nil {
			return ErrCatalog
		}
		if rows.Close() != nil {
			return ErrCatalog
		}
	}
	return nil
}

// Create only a new file and discard incomplete output on any error.
func newOutput(path string, write func(*os.File) error) (err error) {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer func() {
		closeErr := f.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			_ = os.Remove(path)
		}
	}()
	if err = write(f); err != nil {
		return err
	}
	return f.Sync()
}

// Snapshot exports a consistent database, including committed changes still
// in a SQLite write-ahead log. SQLite requires an absent or empty target.
func (s *Store) Snapshot(path string) error {
	if !filepath.IsAbs(path) {
		return ErrCatalog
	}
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	if err = f.Close(); err == nil {
		_, err = s.db.Exec("VACUUM INTO ?", path)
	}
	if err != nil {
		_ = os.Remove(path)
	}
	return err
}

func backupCipher(password string, salt []byte) (cipher.AEAD, error) {
	key, err := pbkdf2.Key(sha256.New, password, salt, 600000, 32)
	if err != nil {
		return nil, err
	}
	defer clear(key)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func transfer(in io.Reader, out io.Writer, password string, bytes int64, decrypt bool) error {
	var header [headerSize + 8]byte
	salt := header[8:24]
	if decrypt {
		if _, err := io.ReadFull(in, header[:headerSize]); err != nil || string(header[:8]) != backupMagic {
			return ErrBackupFormat
		}
	} else {
		copy(header[:], backupMagic)
		if _, err := rand.Read(salt); err != nil {
			return err
		}
		binary.BigEndian.PutUint64(header[24:], uint64(bytes))
	}
	size := int64(binary.BigEndian.Uint64(header[24:]))
	if size < 100 || size > maxBackup {
		return ErrBackupFormat
	}
	gcm, err := backupCipher(password, salt)
	if err != nil {
		return err
	}
	if decrypt {
		if bytes != headerSize+size+((size+chunkSize-1)/chunkSize)*int64(gcm.Overhead()) {
			return ErrBackupFormat
		}
	} else if _, err := out.Write(header[:headerSize]); err != nil {
		return err
	}
	buf := make([]byte, chunkSize+gcm.Overhead())
	defer clear(buf)
	for i := uint64(0); size > 0; i++ {
		n := int(min(size, chunkSize))
		size -= int64(n)
		binary.BigEndian.PutUint64(header[headerSize:], i)
		if decrypt {
			n += gcm.Overhead()
		}
		if _, err := io.ReadFull(in, buf[:n]); err != nil {
			return ErrBackupFormat
		}
		var result []byte
		if decrypt {
			result, err = gcm.Open(buf[:0], nil, buf[:n], header[:])
			if err != nil {
				return ErrBackupFormat
			}
		} else {
			result = gcm.Seal(buf[:0], nil, buf[:n], header[:])
		}
		if _, err := out.Write(result); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) Backup(dest, password string) error {
	if err := ValidatePassword(password); err != nil {
		return err
	}
	dir, err := os.MkdirTemp("", "naranhi-snapshot-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	source := filepath.Join(dir, "library.db")
	if err = s.Snapshot(source); err != nil {
		return err
	}
	return cryptFile(source, dest, password, false)
}

// Restore never opens an unauthenticated SQLite file. The caller owns a
// newly created private folder and activates the result only after validation.
func Restore(source, dest, password string) (*Store, error) {
	if err := ValidatePassword(password); err != nil {
		return nil, err
	}
	if err := cryptFile(source, dest, password, true); err != nil {
		return nil, err
	}
	restored, err := OpenExisting(dest)
	if err != nil {
		_ = os.Remove(dest)
		return nil, ErrCatalog
	}
	return restored, nil
}

func cryptFile(source, dest, password string, decrypt bool) error {
	stat, err := os.Lstat(source)
	if err != nil || !stat.Mode().IsRegular() {
		return ErrBackupFormat
	}
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	return newOutput(dest, func(out *os.File) error { return transfer(in, out, password, stat.Size(), decrypt) })
}
