import "reflect-metadata";
import * as path from "path";
import express from "express";
import session from "express-session";
import cookieParser from "cookie-parser";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import {
  ExpressAdapter,
  NestExpressApplication,
} from "@nestjs/platform-express";
import * as dotenv from "dotenv";
dotenv.config();

async function bootstrap() {
  const server = express();
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule,
    new ExpressAdapter(server),
    { bodyParser: true }
  );

  const SESSION_SECRET = process.env.SESSION_SECRET || "dev_secret";
  app.use(cookieParser());
  app.use(
    session({
      secret: SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 24 * 60 * 60 * 1000,
        httpOnly: true,
        sameSite: "lax",
        secure: false,
      },
    })
  );

  app.use("/public", express.static(path.join(__dirname, "..", "public")));
  app.setBaseViewsDir(path.join(__dirname, "..", "views"));
  app.setViewEngine("ejs");

  server.set("trust proxy", 1);

  const port = process.env.PORT || 3000;
  await app.listen(port as number, "0.0.0.0");
  console.log(`[bithumb-bot] running on port ${port}`);
}
bootstrap();
