import sys
import os
import tempfile
from pathlib import Path

# Add the project root to the Python path
# This allows pytest to find the 'app' module
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

# TestClient's lifespan runs the real bootstrap even when get_db is overridden.
# Never bootstrap the developer's SQLite file or Supabase project during tests.
_test_directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
os.environ["AITASK_DATABASE_URL"] = f"sqlite:///{(Path(_test_directory.name) / 'test.db').as_posix()}"
os.environ["AITASK_ACCESS_PASSCODE"] = ""
os.environ["AITASK_OPENAI_API_KEY"] = ""
os.environ["AITASK_GEMINI_API_KEY"] = ""
