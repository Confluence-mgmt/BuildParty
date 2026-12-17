.PHONY: check lint test

check: lint test

lint:
	npx --yes markdownlint-cli2@0.17.2
	python3 -m yamllint -s .

test:
	python3 -m unittest discover -s tests -t . -v
