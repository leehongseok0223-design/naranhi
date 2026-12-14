package library

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
)

// Progress refreshes need only the page numbers. Do not materialize or
// decompress page text while polling a book-length translation.
func (s *Store) SavedPageNumbers(id, scope string) ([]int, error) {
	rows, err := s.db.Query(`
      SELECT DISTINCT t.page FROM translations t JOIN papers p ON p.id=t.paper_id
      WHERE t.paper_id=? AND t.provider=? AND t.page<=p.pages ORDER BY t.page`, id, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	numbers := []int{}
	for rows.Next() {
		var page int
		if err := rows.Scan(&page); err != nil {
			return nil, err
		}
		numbers = append(numbers, page)
	}
	return numbers, rows.Err()
}

// SavedTranslations selects a single provider and option set. Importing a
// different revision of a PDF produces a different content ID.
func (s *Store) SavedTranslations(id, scope string) (map[int]string, error) {
	rows, err := s.db.Query(`
      SELECT t.page,t.body FROM translations t JOIN papers p ON p.id=t.paper_id
      WHERE t.paper_id=? AND t.provider=? AND t.page<=p.pages ORDER BY t.page`, id, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make(map[int]string)
	for rows.Next() {
		var page int
		var body string
		if err := rows.Scan(&page, &body); err != nil {
			return nil, err
		}
		value, err := unpack(body)
		if err != nil {
			return nil, err
		}
		result[page] = value
	}
	return result, rows.Err()
}

// RegionSources returns only native extraction records for this page.
// Identical regions are deduplicated by their normalized geometry and mode.
func (s *Store) RegionSources(id string, page int, scope string) ([]string, error) {
	rows, err := s.db.Query("SELECT body FROM translations WHERE paper_id=? AND page=? AND provider=? LIMIT 100", id, page, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var values []string
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return nil, err
		}
		value, err := unpack(text)
		if err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, rows.Err()
}

// MatchingScan reads only one page and only OCR records for the complete
// page. A different OCR language can produce different text coordinates.
func (s *Store) MatchingScan(id string, number int, text, forced, regular string) ([]string, error) {
	rows, err := s.db.Query(`SELECT provider,source_hash,body FROM translations WHERE paper_id=? AND page=? AND
   ((provider GLOB 'region-source/v1/*' AND source_hash IN (?,?)) OR
    provider IN ('claude','chatgpt') OR provider GLOB 'claude/v1/*' OR provider GLOB 'chatgpt/v1/*')`, id, number, forced, regular)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var scans []string
	hashes := map[string]bool{}
	for rows.Next() {
		var scope, hash, raw string
		if err := rows.Scan(&scope, &hash, &raw); err != nil {
			return nil, err
		}
		body, err := unpack(raw)
		if err != nil {
			return nil, err
		}
		if strings.HasPrefix(scope, "region-source/") {
			scans = append(scans, body)
		} else if body == text {
			hashes[hash] = true
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var matches []string
	for _, raw := range scans {
		var scan struct{ Text string }
		if json.Unmarshal([]byte(raw), &scan) != nil {
			continue
		}
		sum := sha256.Sum256([]byte("en-ko/v1\n" + scan.Text))
		if hashes[hex.EncodeToString(sum[:])] {
			matches = append(matches, raw)
		}
	}
	return matches, nil
}
