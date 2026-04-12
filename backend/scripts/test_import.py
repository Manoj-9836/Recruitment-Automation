import traceback

try:
    import importlib
    importlib.import_module('app.main')
    print('imported app.main OK')
except Exception:
    traceback.print_exc()
