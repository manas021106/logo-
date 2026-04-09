import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import archiver from 'archiver';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import { createServer as createViteServer } from 'vite';

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

// Configure Multer for memory storage
const storage = multer.memoryStorage();
const upload = multer({ storage }).fields([
  { name: 'images', maxCount: 50 },
  { name: 'logo', maxCount: 1 }
]);

// Temporary storage for processed images (in-memory for this simple app)
// In a real production app, you'd use a temporary directory or cloud storage.
let processedFiles: { name: string; buffer: Buffer }[] = [];

app.post('/api/process-images', upload, async (req: any, res: any) => {
  try {
    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const images = files['images'];
    const logoFile = files['logo']?.[0];

    if (!images || images.length === 0) {
      return res.status(400).json({ error: 'No images uploaded' });
    }

    if (!logoFile) {
      return res.status(400).json({ error: 'No logo uploaded' });
    }

    const settings = JSON.parse(req.body.settings || '{}');
    const {
      size = 20, // percentage
      position = 'bottom-right',
      opacity = 1,
      margin = 20,
      offsetX = 0,
      offsetY = 0
    } = settings;

    processedFiles = [];

    for (const image of images) {
      const imgMetadata = await sharp(image.buffer).metadata();
      // Trim logo to remove transparent padding that might prevent corner alignment
      const logoSharp = sharp(logoFile.buffer).trim();
      const logoMetadata = await logoSharp.metadata();

      if (!imgMetadata.width || !imgMetadata.height || !logoMetadata.width || !logoMetadata.height) {
        continue;
      }

      // Calculate logo size based on the longer dimension for consistency across orientations
      const baseDimension = Math.max(imgMetadata.width, imgMetadata.height);
      const targetWidth = Math.round(baseDimension * (size / 100));
      const targetHeight = Math.round((logoMetadata.height / logoMetadata.width) * targetWidth);

      // Resize logo and apply opacity
      // We use a composite operation with 'dest-in' to apply global opacity
      const resizedLogo = await logoSharp
        .resize(targetWidth, targetHeight)
        .composite([{
          input: Buffer.from([255, 255, 255, Math.round(opacity * 255)]),
          raw: { width: 1, height: 1, channels: 4 },
          tile: true,
          blend: 'dest-in'
        }])
        .toBuffer();

      // Calculate position
      let left = 0;
      let top = 0;

      switch (position) {
        case 'top-left':
          left = margin + offsetX;
          top = margin + offsetY;
          break;
        case 'top-right':
          left = imgMetadata.width - targetWidth - margin - offsetX;
          top = margin + offsetY;
          break;
        case 'bottom-left':
          left = margin + offsetX;
          top = imgMetadata.height - targetHeight - margin - offsetY;
          break;
        case 'bottom-right':
          left = imgMetadata.width - targetWidth - margin - offsetX;
          top = imgMetadata.height - targetHeight - margin - offsetY;
          break;
        case 'center':
          left = Math.round((imgMetadata.width - targetWidth) / 2) + offsetX;
          top = Math.round((imgMetadata.height - targetHeight) / 2) + offsetY;
          break;
      }

      // Ensure logo stays within boundaries
      left = Math.max(0, Math.min(left, imgMetadata.width - targetWidth));
      top = Math.max(0, Math.min(top, imgMetadata.height - targetHeight));

      const processedBuffer = await sharp(image.buffer)
        .composite([{ input: resizedLogo, left, top }])
        .toBuffer();

      processedFiles.push({
        name: `watermarked_${image.originalname}`,
        buffer: processedBuffer
      });
    }

    // Return previews as base64
    const previews = processedFiles.map(file => ({
      name: file.name,
      data: `data:image/png;base64,${file.buffer.toString('base64')}`
    }));

    res.json({ success: true, previews });
  } catch (error) {
    console.error('Processing error:', error);
    res.status(500).json({ error: 'Failed to process images' });
  }
});

app.get('/api/download-zip', (req, res) => {
  if (processedFiles.length === 0) {
    return res.status(400).json({ error: 'No processed images available' });
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename=watermarked_images.zip');

  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.pipe(res);

  processedFiles.forEach(file => {
    archive.append(file.buffer, { name: file.name });
  });

  archive.finalize();
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
