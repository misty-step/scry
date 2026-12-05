PORT ?= 8080

.PHONY: run test build vet verify-formal eval docker clean gallery product-check promises

# Start Scry on PORT in test mode, with seeded demo data. No keys needed.
run:
	SCRY_MODE=test SCRY_SEED_DEMO=1 SCRY_DB=$${SCRY_DB:-data/demo.db} PORT=$(PORT) go run ./cmd/scry

test:
	go vet ./...
	go test ./...

BUILD_SHA ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo dev)

build:
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.buildSHA=$(BUILD_SHA)" -o bin/scry ./cmd/scry
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/scry-watch ./cmd/scry-watch
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.version=$(BUILD_SHA)" -o bin/scry-cli ./cmd/scry-cli

vet:
	go vet ./...

# Quint specs (typecheck, tests, Rust-backend simulation), the rapid state
# machines and transition tables (-race, then deeper), and fuzz smoke runs.
# VERIFY_APALACHE=1 adds bounded Apalache model checking (slow).
verify-formal:
	./scripts/verify-formal.sh

# Live 4-surface micro-eval bench on OpenRouter (grading, explainer, speech,
# drafting). Spends real money from OPENROUTER_API_KEY, uses
# EVAL_MAX_SPEND for pre-dispatch admission; see evals/README.md. Examples:
#   make eval
#   make eval EVAL_ARGS="--surface grading --limit 3"
EVAL_OUT ?= evals/results/latest
EVAL_MAX_SPEND ?= 1.35
EVAL_ARGS ?= --surface all
eval:
	go run ./evals/cmd/scry-eval --out $(EVAL_OUT) --max-spend $(EVAL_MAX_SPEND) $(EVAL_ARGS)

docker:
	docker build --build-arg BUILD_SHA=$(BUILD_SHA) -t scry .

# Living gallery: recapture gallery/screens and gallery/stories from the real
# binary in headed Chrome (needs DISPLAY, /usr/bin/google-chrome, ffmpeg and
# scripts/node_modules), then update gallery/manifest.json and run
# `mirari gallery render`. See README "Promises and the living gallery".
gallery: build
	DISPLAY=$${DISPLAY:-:0} node scripts/capture-gallery.mjs bin/scry gallery

# The pinned Mirari renderer includes shared packages. Check Scry's contract
# in a temporary directory containing only its local intent and PRODUCT.md.
MIRARI ?= mirari
product-check:
	@set -eu; \
	mirari=$$(realpath "$$(command -v "$(MIRARI)")"); \
	contract_dir=$$(mktemp -d); \
	trap 'rm -r -- "$$contract_dir"' EXIT; \
	cp -R intent PRODUCT.md "$$contract_dir"; \
	cd "$$contract_dir"; \
	"$$mirari" render --check

promises: product-check
	$(MIRARI) pkg verify
	$(MIRARI) gallery check
	$(MIRARI) gate

clean:
	rm -rf bin data
