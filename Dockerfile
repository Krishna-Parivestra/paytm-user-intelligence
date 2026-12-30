FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund --prefer-offline
COPY . .
EXPOSE 8080
CMD ["node", "src/api/server.js"]
