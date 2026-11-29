// Command scry-cli is Scry from a terminal: a small client of the headless
// API (/api/v1) for agents and scripts. See internal/cli and
// "scry-cli --help".
package main

import (
	"os"

	"scry/internal/cli"
)

// version is set at build time (-X main.version=...).
var version = "dev"

func main() {
	cli.Version = version
	os.Exit(cli.Run(cli.Env{Args: os.Args[1:], Getenv: os.Getenv, Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stderr}))
}
