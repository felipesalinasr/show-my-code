import os
from flask import Blueprint

bp = Blueprint("legacy", __name__)
DB = os.getenv("DATABASE_URL")


@bp.route("/legacy", methods=["POST"])
def legacy():
    return os.environ["OPENAI_API_KEY"][:0]
