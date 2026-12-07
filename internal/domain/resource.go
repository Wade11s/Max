package domain

import "time"

type Resource struct {
	ID        ResourceID
	Kind      ResourceKind
	CreatedAt time.Time
}

func NewResource(id ResourceID, kind ResourceKind, now time.Time) (Resource, error) {
	if id == "" {
		return Resource{}, invalidf("resource id is empty")
	}
	if !kind.Valid() {
		return Resource{}, invalidf("resource kind %q", kind)
	}
	if now.IsZero() {
		return Resource{}, invalidf("resource creation time is zero")
	}
	return Resource{ID: id, Kind: kind, CreatedAt: now}, nil
}
