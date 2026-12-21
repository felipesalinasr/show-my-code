const express = require('express');
const legacy = require('./lib/legacy');

const app = express();
app.get('/health', (req, res) => res.send(legacy.ok));
app.listen(3000);
