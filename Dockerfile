FROM node:23-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
WORKDIR /app/bot-source
RUN npm install --omit=dev --legacy-peer-deps
WORKDIR /app
ENV NODE_ENV=production
EXPOSE 8080
CMD ["npm", "start"]
