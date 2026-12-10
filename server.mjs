import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import db from './database.mjs';

const app = express();
const port = 3001;
const upload = multer({ storage: multer.memoryStorage() });

app.use(express.static('public'));
app.use(express.json());

// Отдача результатов
app.use('/results', express.static('jobs'));

app.post('/api/jobs', upload.array('files', 10), async (req, res) => {
    let jobDirectory;
    let id;

    try {
        // 1. Проверка порога (целое число от 0 до 255)
        let threshold = 0;
        let thresholdRaw = null;

        if (req.body.params) {
            try {
                const parsed = JSON.parse(req.body.params);
                thresholdRaw = parsed.threshold;
            } catch {
                return res.status(400).json({ error: 'Неверный формат JSON параметров' });
            }
        } else if (req.body.threshold !== undefined) {
            thresholdRaw = req.body.threshold;
        }

        if (thresholdRaw !== null && thresholdRaw !== undefined) {
            threshold = Number(thresholdRaw);
            if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
                return res.status(400).json({ error: 'Порог должен быть целым числом от 0 до 255' });
            }
        }

        // 2. Проверка файлов
        if (!req.files || req.files.length !== 2) {
            return res.status(400).json({ error: 'Загрузите ровно два изображения' });
        }

        // Проверка размеров изображений
        let width = 0, height = 0;
        for (const file of req.files) {
            let metadata;
            try {
                metadata = await sharp(file.buffer).metadata();
            } catch {
                return res.status(400).json({ error: 'Не удалось прочитать изображение' });
            }
            if (width === 0) {
                width = metadata.width;
                height = metadata.height;
            } else if (metadata.width !== width || metadata.height !== height) {
                return res.status(400).json({ error: 'Изображения должны быть одинакового размера' });
            }
        }

        // 3. Создание задания
        id = crypto.randomUUID();
        jobDirectory = path.join('jobs', id);
        await fs.mkdir(jobDirectory, { recursive: true });

        await fs.writeFile(path.join(jobDirectory, 'a.png'), req.files[0].buffer);
        await fs.writeFile(path.join(jobDirectory, 'b.png'), req.files[1].buffer);

        const now = new Date().toISOString();
        
        db.prepare(`
            INSERT INTO jobs (id, status, threshold, created_at, updated_at)
            VALUES (?, 'queued', ?, ?, ?)
        `).run(id, threshold, now, now);

        res.status(201).json({ id, status: 'queued' });

    } catch (error) {
        console.error(error);
        if (jobDirectory) {
            await fs.rm(jobDirectory, { recursive: true, force: true }).catch(() => {});
        }
        res.status(500).json({ error: 'Внутренняя ошибка сервера' });
    }
});

app.get('/api/jobs/:id', (req, res) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
    if (!job) return res.status(404).json({ error: 'Задание не найдено' });
    res.json(job);
});

app.listen(port, '127.0.0.1', () => {
    console.log(`Сервер запущен на http://127.0.0.1:${port}`);
});
