import os

os.environ.setdefault("AGENTCLOUD_TEST_MODE", "1")
os.environ.setdefault("APPS_DOMAIN", "apps.example.com")  # URL config has no defaults
os.environ.setdefault("APPS_SCHEME", "https")
