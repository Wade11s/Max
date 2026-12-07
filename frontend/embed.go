// Package frontend embeds the Vite build for a plain `go build` app.
package frontend

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// FS returns the built page tree.
func FS() fs.FS {
	web, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	return web
}
