package domain

// Origin records who produced a record. Agent and human origin stay visible
// on tags, assignments, notes, relations, and tasks.
type Origin string

const (
	OriginHuman Origin = "human"
	OriginAgent Origin = "agent"
)

func (o Origin) Valid() bool { return o == OriginHuman || o == OriginAgent }

// ResourceKind limits what can be tagged or related. Chat messages and
// relations are deliberately absent.
type ResourceKind string

const (
	ResourceContentItem ResourceKind = "content_item"
	ResourcePassage     ResourceKind = "passage"
	ResourceHighlight   ResourceKind = "highlight"
	ResourceNote        ResourceKind = "note"
	ResourceSummary     ResourceKind = "summary"
)

func (k ResourceKind) Valid() bool {
	switch k {
	case ResourceContentItem, ResourcePassage, ResourceHighlight, ResourceNote, ResourceSummary:
		return true
	}
	return false
}
