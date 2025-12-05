import { Controller, Get, Post, Req, Res, Body } from '@nestjs/common';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('login')
  loginPage(@Req() req, @Res() res) {
    res.render('auth/login', { error: null });
  }

  @Get('register')
  registerPage(@Req() req, @Res() res) {
    res.render('auth/register', { error: null, ok: null });
  }

  @Post('register')
  async register(@Body() body, @Res() res) {
    try {
      const { email, password } = body;
      await this.auth.signUp(email, password);
      res.render('auth/register', { error: null, ok: '가입 완료! 이메일 인증 후 로그인해주세요.' });
    } catch (e: any) {
      res.render('auth/register', { error: e.message || '등록 실패', ok: null });
    }
  }

  @Post('login')
  async doLogin(@Body() body, @Req() req, @Res() res) {
    try {
      const { email, password } = body;
      const { user, profile } = await this.auth.signIn(email, password);
      if (!profile?.paid_verified) {
        return res.render('auth/login', { error: '관리자 유료 인증 전까지 로그인할 수 없습니다.' });
      }
      req.session.user = {
        id: user!.id,
        email: user!.email,
        paid_verified: profile.paid_verified,
      };
      res.redirect('/');
    } catch (e: any) {
      res.render('auth/login', { error: e.message || '로그인 실패' });
    }
  }

  @Post('logout')
  async logout(@Req() req, @Res() res) {
    req.session.destroy(() => {});
    res.redirect('/auth/login');
  }
}
