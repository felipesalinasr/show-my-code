from api.db import session


class Note:
    def __init__(self, text):
        self.text = text
        session.append(self)
