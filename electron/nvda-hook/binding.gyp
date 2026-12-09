{
  # The NVDA chord hook is Windows-only: it is never built on Mac or
  # Linux (scripts/build-nvda-hook.mjs exits before invoking node-gyp
  # there). Raw N-API only, so the binary loads in Electron without a
  # rebuild against Electron's headers.
  "targets": [
    {
      "target_name": "nvda_hook",
      "sources": ["nvda_hook.cc"],
      "defines": ["NAPI_VERSION=8"],
      "conditions": [
        [
          "OS==\"win\"",
          {
            "msvs_settings": {
              "VCCLCompilerTool": {
                "ExceptionHandling": 0
              }
            }
          }
        ]
      ]
    }
  ]
}
