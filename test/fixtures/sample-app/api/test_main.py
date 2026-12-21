import os
from api.main import app

STRIPE = "https://api.stripe.com/v1/charges"
os.environ["TEST_ONLY_ENV"] = "1"


@app.get("/test-only")
def test_only():
    pass
