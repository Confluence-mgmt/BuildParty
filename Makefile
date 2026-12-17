.PHONY: check lint test harness-test harness-live

check: lint test

lint:
	npx --yes markdownlint-cli2@0.17.2
	python3 -m yamllint -s .

test: harness-test
	python3 -m unittest discover -s tests -t . -v

# T-05 studio harness: typecheck, mocked tests (no API key), and the real-Godot
# health check (installs the pinned Godot when CI=true or BP_GODOT_TESTS=1).
harness-test:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/harness && npm run typecheck && npm test && npm run test:godot

# Live end to end with real Claude models. Skips without ANTHROPIC_API_KEY.
harness-live:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/harness && BP_LIVE=1 npm run test:live
