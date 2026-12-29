package main

import (
	"embed"
	"html/template"
	"log"
	"net/http"
)

// The public pages Google asks for before it lets an app out of testing. They
// work without JavaScript or signing in.
//
//go:embed pages/*.html
var pageFiles embed.FS

func (s *Server) page(name string) http.HandlerFunc {
	t := template.Must(template.ParseFS(pageFiles, "pages/layout.html", "pages/"+name+".html"))
	data := struct{ Operator, Contact string }{s.cfg.Operator, s.cfg.Contact}
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if err := t.ExecuteTemplate(w, "layout", data); err != nil {
			log.Printf("page %s: %v", name, err)
		}
	}
}
