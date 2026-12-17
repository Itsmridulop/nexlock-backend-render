FROM node:20-alpine

RUN apk add --no-cache libc6-compat openssl

WORKDIR /app

# Install pnpm globally
RUN npm install -g pnpm

# Copy package config and ORM files
COPY package.json tsconfig.json ./
COPY prisma ./prisma/

# Install dependencies
RUN pnpm install

# Copy source files
COPY src ./src/


# Generate Prisma Client and compile TypeScript
RUN pnpm prisma generate
RUN pnpm run build

EXPOSE 5000

ENV NODE_ENV=production

CMD ["pnpm", "start"]
