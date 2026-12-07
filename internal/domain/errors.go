package domain

import (
	"errors"
	"fmt"
)

var (
	ErrInvalid              = errors.New("domain: invalid value")
	ErrState                = errors.New("domain: invalid state")
	ErrConflict             = errors.New("domain: conflict")
	ErrConfirmationRequired = errors.New("domain: explicit user confirmation required")
)

// RevisionConflict carries the current note so the caller can present a diff
// instead of overwriting another edit.
type RevisionConflict struct {
	NoteID          NoteID
	Expected        int
	Current         int
	CurrentTitle    string
	CurrentMarkdown string
}

func (e *RevisionConflict) Error() string {
	return fmt.Sprintf("note %s is at revision %d, expected %d", e.NoteID, e.Current, e.Expected)
}

func (e *RevisionConflict) Unwrap() error { return ErrConflict }

func invalidf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

func statef(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrState, fmt.Sprintf(format, args...))
}
