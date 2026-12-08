package domain

import "crypto/rand"

type (
	ContentID        string
	VersionID        string
	BlockID          string
	ResourceID       string
	TagID            string
	TagMergeID       string
	AssignmentID     string
	AuditID          string
	RelationID       string
	NoteID           string
	TaskID           string
	EventID          string
	RecommendationID string
	SavedViewID      string
)

func NewContentID() ContentID               { return ContentID("ci_" + rand.Text()) }
func NewVersionID() VersionID               { return VersionID("cv_" + rand.Text()) }
func NewBlockID() BlockID                   { return BlockID("tb_" + rand.Text()) }
func NewResourceID() ResourceID             { return ResourceID("rs_" + rand.Text()) }
func NewTagID() TagID                       { return TagID("tg_" + rand.Text()) }
func NewTagMergeID() TagMergeID             { return TagMergeID("tm_" + rand.Text()) }
func NewAssignmentID() AssignmentID         { return AssignmentID("ta_" + rand.Text()) }
func NewAuditID() AuditID                   { return AuditID("au_" + rand.Text()) }
func NewRelationID() RelationID             { return RelationID("rl_" + rand.Text()) }
func NewNoteID() NoteID                     { return NoteID("nt_" + rand.Text()) }
func NewTaskID() TaskID                     { return TaskID("tk_" + rand.Text()) }
func NewEventID() EventID                   { return EventID("ev_" + rand.Text()) }
func NewRecommendationID() RecommendationID { return RecommendationID("rc_" + rand.Text()) }
func NewSavedViewID() SavedViewID           { return SavedViewID("sv_" + rand.Text()) }

func NewMessageID() string { return "msg_" + rand.Text() }

func NewProposalID() string { return "dp_" + rand.Text() }
