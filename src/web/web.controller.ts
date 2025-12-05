import { Controller, Get, Req, Res } from '@nestjs/common';

@Controller()
export class WebController {
  @Get('/')
  async home(@Req() req, @Res() res) {
    if (!req.session?.user) return res.redirect('/auth/login');
    res.render('index', { user: req.session.user });
  }
}
