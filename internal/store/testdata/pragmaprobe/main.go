// Command pragmaprobe opens a Scry database the way every production
// binary does (store.Open) and prints the durability settings SQLite is
// really running with. TestProductionBinaryKeepsWALAndFullSync builds it
// with "go build" and runs it: it is the proof that the test-only
// synchronous=OFF (see store/dsn.go) cannot reach a non-test binary.
package main

import (
	"fmt"
	"os"

	"scry/internal/store"
)

func main() {
	st, err := store.Open(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer st.Close()
	var journal string
	var sync int
	if err := st.DB().QueryRow(`PRAGMA journal_mode`).Scan(&journal); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := st.DB().QueryRow(`PRAGMA synchronous`).Scan(&sync); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("journal_mode=%s synchronous=%d\n", journal, sync)
}
