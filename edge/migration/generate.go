//go:build ignore

// Run from edge/migration to refresh the reviewed D1 schema from the current store.
package main

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"scry/internal/store"
)

func main() {
	dir, err := os.MkdirTemp("", "scry-empty-")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(dir)
	db, err := store.Open(filepath.Join(dir, "blank.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	rows, err := db.DB().Query(`SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND tbl_name NOT IN ('sessions','local_credentials') ORDER BY type='trigger',rowid`)
	if err != nil {
		log.Fatal(err)
	}
	defer rows.Close()
	fmt.Println("-- Generated with go run generate.go > schema.sql. No legacy sign-in state.")
	for rows.Next() {
		var sql string
		if err := rows.Scan(&sql); err != nil {
			log.Fatal(err)
		}
		fmt.Println(sql + ";")
	}
	if err := rows.Err(); err != nil {
		log.Fatal(err)
	}
}
