package app

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

const (
	// RelationTaskTimeout is the acceptance budget for one relation attempt.
	RelationTaskTimeout = 240 * time.Second
	// relationCandidateBlocks bounds the blocks one candidate contributes.
	relationCandidateBlocks = 40
	// relationCandidateRunes bounds the text one candidate contributes.
	relationCandidateRunes = 4000
	// relationSourceTags bounds the tags read to find shared-tag candidates.
	relationSourceTags = 12
	// relationSearchHits bounds the FTS rows used to rank candidates.
	relationSearchHits = 40
	// relationTagNamesPerTarget bounds the tag names shown for each target.
	relationTagNamesPerTarget = 12
)

// RelationView is one relation with its directed evidence and item titles.
type RelationView struct {
	Relation    domain.Relation
	FromTitle   string
	ToTitle     string
	FromContent domain.ContentID
	ToContent   domain.ContentID
	FromQuotes  []domain.Citation
	ToQuotes    []domain.Citation
}

func (r *Reader) ListRelations(ctx context.Context, id domain.ContentID) ([]RelationView, error) {
	page, err := r.store.ListRelations(ctx, domain.ResourceID(id), store.Page{Size: store.MaxPageSize})
	if err != nil {
		return nil, err
	}
	out := make([]RelationView, 0, len(page.Relations))
	for _, relation := range page.Relations {
		if relation.Status == domain.RelationDismissed {
			continue
		}
		view := RelationView{Relation: relation}
		if item, err := r.store.GetContent(ctx, domain.ContentID(relation.From)); err == nil {
			view.FromTitle = item.Title
			view.FromContent = item.ID
		}
		if item, err := r.store.GetContent(ctx, domain.ContentID(relation.To)); err == nil {
			view.ToTitle = item.Title
			view.ToContent = item.ID
		}
		evidence, err := r.store.ListRelationEvidence(ctx, relation.ID)
		if err != nil {
			return nil, err
		}
		view.FromQuotes = evidence.From
		view.ToQuotes = evidence.To
		out = append(out, view)
	}
	sort.SliceStable(out, func(i, j int) bool {
		left, right := out[i].Relation, out[j].Relation
		if left.Status != right.Status {
			return left.Status == domain.RelationPinned
		}
		return left.UpdatedAt.After(right.UpdatedAt)
	})
	return out, nil
}

func (r *Reader) PinRelation(ctx context.Context, id domain.RelationID) (domain.Relation, error) {
	return r.store.PinRelation(ctx, id, r.now())
}

func (r *Reader) DismissRelation(ctx context.Context, id domain.RelationID) (domain.RelationDismissal, error) {
	return r.store.DismissRelation(ctx, id, r.now())
}

// SubmitRelationTask queues one explicit discover_relations task. Relation
// discovery never runs as a side effect of opening or summarizing an item.
func (r *Reader) SubmitRelationTask(ctx context.Context, contentID domain.ContentID, language string) (TaskView, error) {
	agentID, err := r.ensureAgentAvailable(ctx, domain.TaskDiscoverRelations)
	if err != nil {
		return TaskView{}, err
	}
	lang, err := taskLanguage(language, r.agentCfg.Language)
	if err != nil {
		return TaskView{}, err
	}
	view, err := r.GetItem(ctx, contentID)
	if err != nil {
		return TaskView{}, err
	}
	if view.Readable == nil {
		return TaskView{}, fmt.Errorf("%w: the item has no readable text yet", domain.ErrInvalid)
	}
	candidates, err := r.relationCandidates(ctx, view)
	if err != nil {
		return TaskView{}, err
	}
	if len(candidates) == 0 {
		return TaskView{}, fmt.Errorf("%w: no prior reading shares a topic or tag with this item yet", domain.ErrState)
	}
	key, err := idempotencyKey(struct {
		Kind     domain.TaskKind
		Agent    domain.AgentID
		Provider string
		Model    string
		Language domain.Language
		Content  domain.ContentID
		Version  domain.VersionID
	}{
		Kind: domain.TaskDiscoverRelations, Agent: agentID,
		Provider: r.agentCfg.Target.Provider, Model: r.agentCfg.Target.Model,
		Language: lang, Content: contentID, Version: view.Readable.ID,
	})
	if err != nil {
		return TaskView{}, err
	}
	req := domain.TaskRequest{
		Kind:           domain.TaskDiscoverRelations,
		AgentID:        string(agentID),
		Provider:       r.agentCfg.Target.Provider,
		Model:          r.agentCfg.Target.Model,
		Language:       string(lang),
		IdempotencyKey: "relations:" + key,
		ContentID:      contentID,
	}
	submission, err := r.store.SubmitTask(ctx, req, r.now())
	if err != nil {
		return TaskView{}, err
	}
	if !submission.Reused && submission.Task.State.Active() {
		r.signalAgentWork()
	}
	return TaskFrom(submission.Task), nil
}

type ReadingRecommendationView struct {
	Recommendation domain.ReadingRecommendation
	Item           ItemView
}

func (r *Reader) ReadingRecommendations(ctx context.Context) ([]ReadingRecommendationView, error) {
	status := domain.RecommendationSuggested
	page, err := r.store.ListRecommendations(ctx, &status, store.Page{Size: store.MaxPageSize})
	if err != nil {
		return nil, err
	}
	out := make([]ReadingRecommendationView, 0, len(page.Items))
	for _, recommendation := range page.Items {
		item, err := r.GetItem(ctx, recommendation.ItemID)
		if err != nil {
			continue
		}
		out = append(out, ReadingRecommendationView{Recommendation: recommendation, Item: item})
	}
	return out, nil
}

func (r *Reader) DismissRecommendation(ctx context.Context, id domain.RecommendationID) (domain.ReadingRecommendation, error) {
	return r.store.DismissRecommendation(ctx, id, r.now())
}

// relationCandidates builds the bounded candidate set from shared tags and
// full-text hits. Similarity only proposes a candidate; a Relation still needs
// quotes from both sides.
func (r *Reader) relationCandidates(ctx context.Context, view ItemView) ([]domain.RelationCandidate, error) {
	self := domain.ResourceID(view.Item.ID)
	shared := map[domain.ContentID]int{}
	tags, err := r.store.ListTagAssignments(ctx, store.AssignmentQuery{
		Page:       store.Page{Size: relationSourceTags},
		ResourceID: &self,
	})
	if err != nil {
		return nil, err
	}
	for _, assignment := range tags.Assignments {
		tag := assignment.TagID
		page, err := r.store.ListTagAssignments(ctx, store.AssignmentQuery{
			Page:  store.Page{Size: 50},
			TagID: &tag,
		})
		if err != nil {
			return nil, err
		}
		for _, other := range page.Assignments {
			if other.ResourceID == self {
				continue
			}
			shared[domain.ContentID(other.ResourceID)]++
		}
	}
	hits := map[domain.ContentID]int{}
	if query := relationFTSQuery(view.Item.Title); query != "" {
		found, err := r.store.Search(ctx, store.SearchQuery{
			Text: query,
			Page: store.Page{Size: relationSearchHits},
		})
		if err != nil {
			return nil, err
		}
		for _, hit := range found.Hits {
			if hit.ContentID == view.Item.ID {
				continue
			}
			hits[hit.ContentID]++
		}
	}
	ids := make([]domain.ContentID, 0, len(shared)+len(hits))
	seen := map[domain.ContentID]bool{}
	for id := range shared {
		seen[id] = true
		ids = append(ids, id)
	}
	for id := range hits {
		if !seen[id] {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	resources := make([]domain.ResourceID, len(ids))
	for index, id := range ids {
		resources[index] = domain.ResourceID(id)
	}
	kinds, err := r.store.ResourceKinds(ctx, resources)
	if err != nil {
		return nil, err
	}
	proposals := make([]domain.RelationCandidate, 0, len(ids))
	for _, id := range ids {
		if kinds[domain.ResourceID(id)] != string(domain.ResourceContentItem) {
			continue
		}
		proposals = append(proposals, domain.RelationCandidate{
			ContentID:  id,
			SharedTags: shared[id],
			SearchHits: hits[id],
		})
	}
	return domain.SelectRelationCandidates(view.Item.ID, proposals, domain.MaxRelationCandidates)
}

// packRelationCandidates loads each candidate's readable blocks and the tag
// names an Agent may reuse. Candidates without readable text are dropped.
func (r *Reader) packRelationCandidates(ctx context.Context, view ItemView) ([]agent.Candidate, []agent.TagTarget, error) {
	selected, err := r.relationCandidates(ctx, view)
	if err != nil {
		return nil, nil, err
	}
	if len(selected) == 0 {
		return nil, nil, nil
	}
	candidates := make([]agent.Candidate, 0, len(selected))
	for _, candidate := range selected {
		item, err := r.store.GetContent(ctx, candidate.ContentID)
		if err != nil || item.CurrentVersion == "" {
			continue
		}
		version, err := r.store.GetVersion(ctx, item.CurrentVersion)
		if err != nil || version.State != domain.ExtractionSucceeded {
			continue
		}
		runes, err := r.normalizedRunes(ctx, version)
		if err != nil {
			continue
		}
		pack, err := r.candidateBlocks(ctx, version, runes)
		if err != nil {
			continue
		}
		if len(pack) == 0 {
			continue
		}
		candidates = append(candidates, agent.Candidate{
			ContentID: item.ID,
			VersionID: version.ID,
			Title:     item.Title,
			Source:    item.Source,
			Blocks:    pack,
		})
	}
	if len(candidates) == 0 {
		return nil, nil, nil
	}
	targets := make([]domain.ResourceID, 0, len(candidates)+1)
	targets = append(targets, domain.ResourceID(view.Item.ID))
	for _, candidate := range candidates {
		targets = append(targets, domain.ResourceID(candidate.ContentID))
	}
	names, err := r.store.TagNamesForResources(ctx, targets)
	if err != nil {
		return nil, nil, err
	}
	tagTargets := make([]agent.TagTarget, 0, len(candidates)+1)
	tagTargets = append(tagTargets, agent.TagTarget{
		ResourceID: domain.ResourceID(view.Item.ID),
		Title:      view.Item.Title,
		Tags:       truncateStrings(names[domain.ResourceID(view.Item.ID)], relationTagNamesPerTarget),
	})
	for _, candidate := range candidates {
		tagTargets = append(tagTargets, agent.TagTarget{
			ResourceID: domain.ResourceID(candidate.ContentID),
			Title:      candidate.Title,
			Tags:       truncateStrings(names[domain.ResourceID(candidate.ContentID)], relationTagNamesPerTarget),
		})
	}
	return candidates, tagTargets, nil
}

func (r *Reader) candidateBlocks(ctx context.Context, version domain.ContentVersion, runes []rune) ([]agent.SourceBlock, error) {
	page, err := r.store.ListBlocks(ctx, version.ID, store.Page{Size: relationCandidateBlocks})
	if err != nil {
		return nil, err
	}
	blocks := make([]agent.SourceBlock, 0, len(page.Blocks))
	used := 0
	for _, block := range page.Blocks {
		if block.StartChar < 0 || block.EndChar > len(runes) || block.EndChar <= block.StartChar {
			continue
		}
		text := string(runes[block.StartChar:block.EndChar])
		if strings.TrimSpace(text) == "" {
			continue
		}
		size := len([]rune(text))
		if used+size > relationCandidateRunes && len(blocks) > 0 {
			break
		}
		blocks = append(blocks, agent.SourceBlock{
			ID:        block.ID,
			StartChar: block.StartChar,
			Page:      block.Page,
			Text:      text,
		})
		used += size
	}
	return blocks, nil
}

// relationFTSQuery turns a title into a bounded OR query of quoted tokens so
// punctuation and FTS operators in a title cannot break the search.
func relationFTSQuery(title string) string {
	words := make([]string, 0, 5)
	for _, field := range strings.FieldsFunc(strings.ToLower(title), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r)
	}) {
		if len([]rune(field)) < 3 {
			continue
		}
		words = append(words, `"`+strings.ReplaceAll(field, `"`, `""`)+`"`)
		if len(words) == 5 {
			break
		}
	}
	return strings.Join(words, " OR ")
}

func truncateStrings(values []string, limit int) []string {
	if len(values) <= limit {
		return values
	}
	return values[:limit]
}
