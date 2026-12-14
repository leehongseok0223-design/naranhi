package main

import "naranhi/unified/internal/library"

func (a *App) ApplyOrganization(plan library.BatchEdit) error {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return errLibrary
	}
	return a.db.ApplyBatch(plan)
}
