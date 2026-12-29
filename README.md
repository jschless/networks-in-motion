# Networks in motion

An interactive networking textbook. Every figure runs a model of the protocol it describes.

    python3 build.py                  # writes site/ and preview/
    python3 -m http.server -d site    # read it at localhost:8000
    node --test test/*.test.js        # the packet test needs tshark

- `src/pages/` chapter text. The first line of each page is its metadata.
- `src/js/*.js` protocol models and the packet encoder. No drawing code, so they can be tested.
- `src/js/kit.js` the shared figure parts: topology, ladder, timeline, packet view. No protocol code.
- `src/js/figs/` one file per figure, joining a model to the kit.

- `src/configs/` annotated example configs, one file per task. `tools/check_configs.py` parses them with Batfish.

To add a chapter, add its page and list it in `src/book.json`. REQUIREMENTS.md has the rules for chapters.
