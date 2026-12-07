// Package blob stores content-addressed files with atomic visibility.
package blob

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var ErrInvalidHash = errors.New("blob: invalid hash")

type Ref struct {
	Hash string
	Size int64
}

type Store struct {
	root    string
	tmpDir  string
	objRoot string
}

func New(root string) (*Store, error) {
	if root == "" {
		return nil, errors.New("blob: root is empty")
	}
	root = filepath.Clean(root)
	objRoot := filepath.Join(root, "sha256")
	tmpDir := filepath.Join(root, "tmp")
	if err := os.MkdirAll(objRoot, 0o700); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(tmpDir, 0o700); err != nil {
		return nil, err
	}
	return &Store{root: root, tmpDir: tmpDir, objRoot: objRoot}, nil
}

func (s *Store) Root() string { return s.root }

func (s *Store) Path(hash string) string {
	if !validHash(hash) {
		return ""
	}
	return filepath.Join(s.objRoot, hash[:2], hash[2:])
}

// Put stores r atomically. A reader error leaves no visible blob.
func (s *Store) Put(ctx context.Context, r io.Reader) (Ref, error) {
	if err := ctx.Err(); err != nil {
		return Ref{}, err
	}
	tmp, err := os.CreateTemp(s.tmpDir, "blob-*.partial")
	if err != nil {
		return Ref{}, err
	}
	tmpName := tmp.Name()
	cleanup := func() {
		tmp.Close()
		os.Remove(tmpName)
	}
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(tmp, hash), &contextReader{ctx: ctx, r: r})
	if err != nil {
		cleanup()
		return Ref{}, err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return Ref{}, err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return Ref{}, err
	}
	sum := hex.EncodeToString(hash.Sum(nil))
	final := s.Path(sum)
	if final == "" {
		os.Remove(tmpName)
		return Ref{}, ErrInvalidHash
	}
	if err := ctx.Err(); err != nil {
		os.Remove(tmpName)
		return Ref{}, err
	}
	if err := os.MkdirAll(filepath.Dir(final), 0o700); err != nil {
		os.Remove(tmpName)
		return Ref{}, err
	}
	if err := os.Rename(tmpName, final); err != nil {
		os.Remove(tmpName)
		return Ref{}, err
	}
	return Ref{Hash: sum, Size: size}, nil
}

func (s *Store) PutBytes(ctx context.Context, data []byte) (Ref, error) {
	return s.Put(ctx, bytes.NewReader(data))
}

func (s *Store) Open(hash string) (*os.File, error) {
	if !validHash(hash) {
		return nil, fmt.Errorf("%w: %q", ErrInvalidHash, hash)
	}
	return os.Open(s.Path(hash))
}

func (s *Store) ReadFile(hash string) ([]byte, error) {
	f, err := s.Open(hash)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

func (s *Store) Stat(hash string) (Ref, error) {
	if !validHash(hash) {
		return Ref{}, fmt.Errorf("%w: %q", ErrInvalidHash, hash)
	}
	info, err := os.Stat(s.Path(hash))
	if err != nil {
		return Ref{}, err
	}
	return Ref{Hash: hash, Size: info.Size()}, nil
}

func (s *Store) Delete(hash string) error {
	if !validHash(hash) {
		return fmt.Errorf("%w: %q", ErrInvalidHash, hash)
	}
	path := s.Path(hash)
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	os.Remove(filepath.Dir(path))
	return nil
}

func (s *Store) CleanupTemps(age time.Duration) (int, error) {
	if age < 0 {
		return 0, fmt.Errorf("blob: cleanup age %s is negative", age)
	}
	cutoff := time.Now().Add(-age)
	return s.cleanupTemps(func(info os.FileInfo) bool { return info.ModTime().Before(cutoff) })
}

func (s *Store) CleanupAllTemps() (int, error) {
	return s.cleanupTemps(func(os.FileInfo) bool { return true })
}

func (s *Store) cleanupTemps(stale func(os.FileInfo) bool) (int, error) {
	entries, err := os.ReadDir(s.tmpDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, err
	}
	removed := 0
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil {
			return removed, err
		}
		if !stale(info) {
			continue
		}
		if err := os.Remove(filepath.Join(s.tmpDir, entry.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
			return removed, err
		}
		removed++
	}
	return removed, nil
}

// Reconcile removes blobs rejected by keep.
func (s *Store) Reconcile(ctx context.Context, keep func(hash string) bool) (int, error) {
	shards, err := os.ReadDir(s.objRoot)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, err
	}
	removed := 0
	for _, shard := range shards {
		if !shard.IsDir() {
			continue
		}
		shardPath := filepath.Join(s.objRoot, shard.Name())
		entries, err := os.ReadDir(shardPath)
		if err != nil {
			return removed, err
		}
		for _, entry := range entries {
			if err := ctx.Err(); err != nil {
				return removed, err
			}
			if entry.IsDir() {
				continue
			}
			hash := shard.Name() + entry.Name()
			if !validHash(hash) {
				continue
			}
			if keep != nil && keep(hash) {
				continue
			}
			if err := os.Remove(filepath.Join(shardPath, entry.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
				return removed, err
			}
			removed++
		}
		os.Remove(shardPath)
	}
	return removed, nil
}

func validHash(hash string) bool {
	if len(hash) != 64 || strings.ToLower(hash) != hash {
		return false
	}
	_, err := hex.DecodeString(hash)
	return err == nil
}

type contextReader struct {
	ctx context.Context
	r   io.Reader
}

func (c *contextReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}
